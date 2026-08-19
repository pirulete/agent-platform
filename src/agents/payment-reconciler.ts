// ──────────────────────────────────────────────────────────────
// Agent: Payment Reconciler
// Concilia pagos y detecta anomalías
// Inspirado en: conciliación de pagos StreetMove (email parser, Gmail sync)
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface PaymentRecord {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  method: 'transfer' | 'card' | 'cash' | 'payment_link';
  reference?: string;
  date: string;
  status: 'pending' | 'confirmed' | 'failed' | 'refunded';
  metadata?: Record<string, unknown>;
}

interface ReconciliationInput {
  tenantId: string;
  payments: PaymentRecord[];
  expectedTotal: number;
  period: {
    from: string;
    to: string;
  };
}

interface ReconciliationResult {
  matched: PaymentRecord[];
  unmatched: PaymentRecord[];
  anomalies: Array<{
    type: 'overpayment' | 'underpayment' | 'duplicate' | 'missing' | 'suspicious';
    payment?: PaymentRecord;
    description: string;
    severity: 'low' | 'medium' | 'high';
  }>;
  summary: {
    totalReceived: number;
    totalExpected: number;
    difference: number;
    matchRate: number;
  };
}

export const paymentReconcilerAgent = inngest.createFunction(
  {
    id: 'payment-reconciler',
    name: 'Conciliador de Pagos',
    retries: 2,
    concurrency: { limit: 3 },
  },
  { event: 'agent/reconcile-payments' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const reconInput = input as unknown as ReconciliationInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(reconInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as ReconciliationInput;
    });

    // ── Análisis básico de pagos ─────────────────────────────
    const basicAnalysis = await step.run('basic-analysis', async () => {
      const payments = sanitized.payments;
      const confirmed = payments.filter(p => p.status === 'confirmed');
      const pending = payments.filter(p => p.status === 'pending');
      const failed = payments.filter(p => p.status === 'failed');

      const totalReceived = confirmed.reduce((a, b) => a + b.amount, 0);
      const difference = totalReceived - sanitized.expectedTotal;

      // Detectar duplicados (mismo monto, referencia, dentro de 24h)
      const duplicates: PaymentRecord[] = [];
      for (const p of confirmed) {
        const dup = confirmed.find(
          q => q.id !== p.id &&
            q.amount === p.amount &&
            q.reference === p.reference &&
            Math.abs(new Date(q.date).getTime() - new Date(p.date).getTime()) < 86400000
        );
        if (dup && !duplicates.includes(p)) {
          duplicates.push(p);
        }
      }

      return {
        totalReceived,
        difference,
        confirmedCount: confirmed.length,
        pendingCount: pending.length,
        failedCount: failed.length,
        duplicates,
      };
    });

    // ── Análisis con LLM para anomalías complejas ────────────
    const llmAnalysis = await step.run('llm-analysis', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const systemPrompt = `Eres un analista financiero especializado en conciliación de pagos para fintechs.
Analiza los registros de pago y detecta anomalías.
Responde SIEMPRE en JSON válido.
No incluyas datos personales identificables.`;

      const userPrompt = `Analiza estos pagos para el período ${sanitized.period.from} a ${sanitized.period.to}:

Total esperado: $${sanitized.expectedTotal}
Total recibido (confirmados): $${basicAnalysis.totalReceived}
Diferencia: $${basicAnalysis.difference}

Pagos confirmados: ${basicAnalysis.confirmedCount}
Pagos pendientes: ${basicAnalysis.pendingCount}
Pagos fallidos: ${basicAnalysis.failedCount}
Posibles duplicados: ${basicAnalysis.duplicates.length}

Muestra de pagos:
${JSON.stringify(sanitized.payments.slice(0, 20), null, 2)}

Responde con JSON:
{
  "anomalies": [
    {
      "type": "overpayment|underpayment|duplicate|missing|suspicious",
      "paymentId": "id del pago (si aplica)",
      "description": "Descripción de la anomalía",
      "severity": "low|medium|high"
    }
  ],
  "recommendations": ["Recomendación 1", "Recomendación 2"],
  "needsAttention": true|false
}`;

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.3,
          max_tokens: 1500,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'payment-reconciler' },
        }),
      });

      const data = await response.json();
      return JSON.parse(data.choices[0]?.message?.content || '{}');
    });

    // ── Consolidar resultado ─────────────────────────────────
    const result = await step.run('consolidate', async () => {
      const allAnomalies = [
        // Duplicados detectados por regex
        ...basicAnalysis.duplicates.map(p => ({
          type: 'duplicate' as const,
          payment: p,
          description: `Posible duplicado: pago ${p.id} de $${p.amount}`,
          severity: 'medium' as const,
        })),
        // Anomalías del LLM
        ...(llmAnalysis.anomalies || []),
      ];

      return {
        matched: sanitized.payments.filter(p => p.status === 'confirmed'),
        unmatched: sanitized.payments.filter(p => p.status !== 'confirmed'),
        anomalies: allAnomalies,
        summary: {
          totalReceived: basicAnalysis.totalReceived,
          totalExpected: sanitized.expectedTotal,
          difference: basicAnalysis.difference,
          matchRate: Math.round((basicAnalysis.confirmedCount / sanitized.payments.length) * 100),
        },
        recommendations: llmAnalysis.recommendations,
        needsAttention: llmAnalysis.needsAttention || allAnomalies.some(a => a.severity === 'high'),
      };
    });

    return {
      success: true,
      ...result,
    };
  }
);
