// ──────────────────────────────────────────────────────────────
// Agent Workflow — Ejemplo de agente genérico
// ──────────────────────────────────────────────────────────────

import { inngest } from './client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

// ── Agente Generador (ejemplo: genera contenido genérico) ────

export const generateContentAgent = inngest.createFunction(
  {
    id: 'generate-content',
    name: 'Generador de Contenido',
    // Retry policy
    retries: 3,
    concurrency: {
      limit: 10, // Máximo 10 ejecuciones en paralelo por tenant
    },
  },
  // Trigger: cuando llega un evento de tipo agent/generate-content
  { event: 'agent/generate-content' },
  async ({ event, step, wait }) => {
    const { tenantId, type, input } = event.data;

    // ── Paso 1: Sanitizar input (PII) ────────────────────────
    const sanitizedInput = await step.run('sanitize-input', async () => {
      const result = filterPII(JSON.stringify(input));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText);
    });

    // ── Paso 2: Llamar al LLM vía LiteLLM ───────────────────
    const llmResponse = await step.run('call-llm', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const systemPrompt = getSystemPrompt(type);
      const userPrompt = buildUserPrompt(type, sanitizedInput);

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder', // LiteLLM maneja auth
        },
        body: JSON.stringify({
          model: getModelForType(type),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          max_tokens: 2000,
          // Metadata para tracking
          metadata: {
            tenant_id: tenantId,
            agent_type: type,
          },
        }),
      });

      if (!response.ok) {
        throw new Error(`LLM error: ${response.status}`);
      }

      const data = await response.json();
      return {
        content: data.choices[0]?.message?.content,
        usage: data.usage,
        model: data.model,
      };
    });

    // ── Paso 3: Sanitizar output (por si el LLM devuelve PII) ─
    const sanitizedOutput = await step.run('sanitize-output', async () => {
      if (!llmResponse.content) return null;
      const result = filterPII(llmResponse.content);
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return result.filteredText;
    });

    // ── Paso 4: Guardar resultado ────────────────────────────
    const saved = await step.run('save-result', async () => {
      // TODO: Conectar con Drizzle para guardar en workflows + llm_usage
      console.log(JSON.stringify({
        event: 'agent_completed',
        tenantId,
        type,
        model: llmResponse.model,
        tokens: llmResponse.usage,
        timestamp: new Date().toISOString(),
      }));
      return { status: 'saved' };
    });

    return {
      success: true,
      type,
      content: sanitizedOutput,
      usage: llmResponse.usage,
    };
  }
);

// ── Agente Batch (procesa múltiples items) ───────────────────

export const batchProcessAgent = inngest.createFunction(
  {
    id: 'batch-process',
    name: 'Procesamiento Batch',
    retries: 2,
    concurrency: { limit: 5 },
  },
  { event: 'agent/batch-process' },
  async ({ event, step, parallel }) => {
    const { tenantId, items } = event.data;

    // Procesar items en paralelo (máximo 5 a la vez)
    const results = await parallel(
      items.map((item) => async () => {
        return step.run(`process-${item.id}`, async () => {
          // TODO: Lógica de procesamiento por tipo
          return {
            id: item.id,
            status: 'processed',
            type: item.type,
          };
        });
      })
    );

    return {
      success: true,
      processed: results.length,
      results,
    };
  }
);

// ── Helpers ──────────────────────────────────────────────────

function getSystemPrompt(type: string): string {
  const prompts: Record<string, string> = {
    routine: 'Eres un experto en diseño de rutinas de entrenamiento. Genera rutinas personalizadas basadas en el perfil del usuario.',
    analysis: 'Eres un analista de datos. Analiza la información proporcionada y entrega insights accionables.',
    message: 'Eres un asistente de comunicación. Redacta mensajes claros y profesionales.',
    post: 'Eres un creador de contenido fitness. Genera publicaciones engaging para redes sociales.',
  };
  return prompts[type] || prompts.message;
}

function buildUserPrompt(type: string, input: Record<string, unknown>): string {
  return `Tipo: ${type}\n\nDatos:\n${JSON.stringify(input, null, 2)}\n\nGenera el contenido solicitado:`;
}

function getModelForType(type: string): string {
  const models: Record<string, string> = {
    routine: 'gpt-4o',
    analysis: 'claude-sonnet',
    message: 'gpt-4o-mini',
    post: 'gpt-4o-mini',
  };
  return models[type] || 'gpt-4o-mini';
}
