// ──────────────────────────────────────────────────────────────
// Agent: Progress Analyst
// Analiza datos de progreso y entrega insights
// Inspirado en: dashboard alumno StreetMove (estadísticas, progreso)
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface CheckInData {
  date: string;
  exercise: string;
  sets?: number;
  reps?: number;
  weight?: number;
  rpe?: number; // 1-10
  duration?: number; // minutos
  distance?: number; // km
  notes?: string;
}

interface ProgressInput {
  userId: string;
  checkins: CheckInData[];
  period: 'week' | 'month' | 'quarter';
  metrics?: string[]; // métricas específicas a analizar
}

interface ProgressInsight {
  type: 'positive' | 'warning' | 'suggestion' | 'milestone';
  title: string;
  description: string;
  metric?: string;
  value?: number;
  recommendation?: string;
}

export const progressAnalystAgent = inngest.createFunction(
  {
    id: 'progress-analyst',
    name: 'Analista de Progreso',
    retries: 3,
    concurrency: { limit: 5 },
  },
  { event: 'agent/analyze-progress' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const progressInput = input as unknown as ProgressInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(progressInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as ProgressInput;
    });

    // ── Calcular métricas básicas ────────────────────────────
    const metrics = await step.run('calculate-metrics', async () => {
      const checkins = sanitized.checkins;
      const totalSessions = new Set(checkins.map(c => c.date)).size;
      const avgRPE = checkins.filter(c => c.rpe).reduce((a, b) => a + (b.rpe || 0), 0) / checkins.filter(c => c.rpe).length;
      const totalVolume = checkins.reduce((a, b) => a + ((b.sets || 0) * (b.reps || 0) * (b.weight || 0)), 0);
      
      // Detectar tendencia de RPE
      const rpeByDate = checkins
        .filter(c => c.rpe)
        .reduce((acc, c) => {
          if (!acc[c.date]) acc[c.date] = [];
          acc[c.date].push(c.rpe!);
          return acc;
        }, {} as Record<string, number[]>);

      const avgRPEByDate = Object.entries(rpeByDate).map(([date, rpes]) => ({
        date,
        avg: rpes.reduce((a, b) => a + b, 0) / rpes.length,
      }));

      const rpeTrend = avgRPEByDate.length >= 2
        ? avgRPEByDate[avgRPEByDate.length - 1].avg - avgRPEByDate[0].avg
        : 0;

      return {
        totalSessions,
        avgRPE: Math.round(avgRPE * 10) / 10,
        totalVolume,
        rpeTrend,
        daysTracked: Object.keys(rpeByDate).length,
      };
    });

    // ── Analizar con LLM ─────────────────────────────────────
    const analysis = await step.run('analyze-progress', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const systemPrompt = `Eres un analista de rendimiento deportivo.
Analiza los datos de progreso y entrega insights accionables.
Responde SIEMPRE en JSON válido.
No incluyas datos personales identificables.`;

      const userPrompt = `Analiza el progreso del usuario con estas métricas:

Período: ${sanitized.period}
Sesiones totales: ${metrics.totalSessions}
RPE promedio: ${metrics.avgRPE}
Tendencia RPE: ${metrics.rpeTrend > 0 ? 'aumentando' : metrics.rpeTrend < 0 ? 'disminuyendo' : 'estable'} (${metrics.rpeTrend.toFixed(2)})
Volumen total: ${metrics.totalVolume} kg
Días registrados: ${metrics.daysTracked}

Últimos check-ins:
${JSON.stringify(sanitized.checkins.slice(-10), null, 2)}

Responde con JSON:
{
  "insights": [
    {
      "type": "positive|warning|suggestion|milestone",
      "title": "...",
      "description": "...",
      "metric": "rpe|volume|frequency",
      "value": 0,
      "recommendation": "..."
    }
  ],
  "summary": "Resumen general del progreso",
  "nextSteps": ["Siguiente paso 1", "Siguiente paso 2"]
}`;

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder',
        },
        body: JSON.stringify({
          model: 'claude-sonnet',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.5,
          max_tokens: 2000,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'progress-analyst' },
        }),
      });

      const data = await response.json();
      return JSON.parse(data.choices[0]?.message?.content || '{}');
    });

    return {
      success: true,
      metrics,
      insights: analysis.insights,
      summary: analysis.summary,
      nextSteps: analysis.nextSteps,
    };
  }
);
