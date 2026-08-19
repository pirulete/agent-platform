// ──────────────────────────────────────────────────────────────
// Agent: Smart Communicator
// Genera mensajes personalizados (email, WhatsApp, notificación)
// Inspirado en: notificaciones broadcast StreetMove
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface CommunicationInput {
  userId: string;
  type: 'email' | 'whatsapp' | 'notification' | 'sms';
  event: 'welcome' | 'reminder' | 'achievement' | 'missed_session' | 'payment_due' | 'payment_overdue' | 'birthday' | 'custom';
  context: {
    userName?: string;
    achievement?: string;
    daysMissed?: number;
    amount?: number;
    dueDate?: string;
    customMessage?: string;
    [key: string]: unknown;
  };
  tone?: 'formal' | 'friendly' | 'motivational' | 'urgent';
}

interface GeneratedMessage {
  subject?: string; // para email
  body: string;
  cta?: string; // call to action
  channel: string;
}

export const smartCommunicatorAgent = inngest.createFunction(
  {
    id: 'smart-communicator',
    name: 'Comunicador Inteligente',
    retries: 3,
    concurrency: { limit: 10 },
  },
  { event: 'agent/generate-message' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const commInput = input as unknown as CommunicationInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(commInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as CommunicationInput;
    });

    // ── Generar mensaje ──────────────────────────────────────
    const message = await step.run('generate-message', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const toneMap: Record<string, string> = {
        formal: 'profesional y respetuoso',
        friendly: 'cercano y amigable',
        motivational: 'motivacional y inspirador',
        urgent: 'directo y urgente',
      };

      const channelLimits: Record<string, number> = {
        email: 500,
        whatsapp: 300,
        notification: 100,
        sms: 160,
      };

      const systemPrompt = `Eres un experto en comunicación fitness y wellness.
Escribe mensajes claros, personalizados y efectivos para el canal indicado.
Responde SIEMPRE en JSON válido.
No incluyas datos personales del usuario en la respuesta.`;

      const userPrompt = `Genera un mensaje para:
Canal: ${sanitized.type}
Tipo de evento: ${sanitized.event}
Tono: ${toneMap[sanitized.tone || 'friendly']}
Límite: ${channelLimits[sanitized.type || 'notification']} caracteres

Contexto:
${JSON.stringify(sanitized.context, null, 2)}

Responde con JSON:
{
  "subject": "Asunto (solo para email)",
  "body": "Cuerpo del mensaje",
  "cta": "Texto del botón de acción (opcional)"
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
          temperature: 0.8,
          max_tokens: 500,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'smart-communicator' },
        }),
      });

      const data = await response.json();
      const parsed = JSON.parse(data.choices[0]?.message?.content || '{}');

      return {
        subject: parsed.subject,
        body: parsed.body?.substring(0, channelLimits[sanitized.type || 'notification']),
        cta: parsed.cta,
        channel: sanitized.type,
      } as GeneratedMessage;
    });

    // ── Sanitizar output ─────────────────────────────────────
    const sanitizedMessage = await step.run('sanitize-output', async () => {
      const result = filterPII(message.body);
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return {
        ...message,
        body: result.filteredText,
      };
    });

    return {
      success: true,
      message: sanitizedMessage,
    };
  }
);
