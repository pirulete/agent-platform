// ──────────────────────────────────────────────────────────────
// Agent: Routine Generator
// Genera planes de entrenamiento personalizados
// Inspirado en: rutinas online StreetMove (video, temporizador, RPE)
// ──────────────────────────────────────────────────────────────

import { inngest } from '../inngest/client';
import { filterPII, logPIIDetection } from '../middleware/pii-filter';

interface RoutineInput {
  userId: string;
  goal: 'fuerza' | 'resistencia' | 'flexibilidad' | 'perdida_peso' | 'general';
  level: 'principiante' | 'intermedio' | 'avanzado';
  daysPerWeek: number;
  sessionDuration: number; // minutos
  limitations?: string[]; // lesiones, equipamiento disponible
  preferences?: string; // estilo preferido
}

interface Exercise {
  name: string;
  sets: number;
  reps: number | string; // "30s" para isométricos
  rest: number; // segundos
  notes?: string;
}

interface DayRoutine {
  day: string;
  focus: string;
  warmup: Exercise[];
  main: Exercise[];
  cooldown: Exercise[];
  estimatedDuration: number;
}

export const routineGeneratorAgent = inngest.createFunction(
  {
    id: 'routine-generator',
    name: 'Generador de Rutinas',
    retries: 3,
    concurrency: { limit: 5 },
  },
  { event: 'agent/generate-routine' },
  async ({ event, step }) => {
    const { tenantId, input } = event.data;
    const routineInput = input as unknown as RoutineInput;

    // ── Sanitizar input ──────────────────────────────────────
    const sanitized = await step.run('sanitize', async () => {
      const result = filterPII(JSON.stringify(routineInput));
      if (result.hasPII) {
        logPIIDetection(result.masksFound, { tenantId });
      }
      return JSON.parse(result.filteredText) as RoutineInput;
    });

    // ── Generar rutina con LLM ───────────────────────────────
    const routine = await step.run('generate-routine', async () => {
      const litellmUrl = process.env.LITELLM_URL || 'http://localhost:4000';

      const systemPrompt = `Eres un entrenador personal certificado con 10 años de experiencia.
Genera rutinas de entrenamiento seguras, efectivas y progresivas.
Responde SIEMPRE en JSON válido con la estructura solicitada.
No incluyas datos personales en la respuesta.`;

      const userPrompt = `Genera una rutina semanal con estas características:
- Objetivo: ${sanitized.goal}
- Nivel: ${sanitized.level}
- Días por semana: ${sanitized.daysPerWeek}
- Duración por sesión: ${sanitized.sessionDuration} minutos
- Limitaciones: ${sanitized.limitations?.join(', ') || 'Ninguna'}
- Preferencias: ${sanitized.preferences || 'Ninguna'}

Responde con JSON:
{
  "routine": [
    {
      "day": "Lunes",
      "focus": "Tren superior",
      "warmup": [{ "name": "...", "sets": 1, "reps": "10", "rest": 30 }],
      "main": [{ "name": "...", "sets": 4, "reps": "8-12", "rest": 90 }],
      "cooldown": [{ "name": "...", "sets": 1, "reps": "30s", "rest": 0 }],
      "estimatedDuration": 45
    }
  ],
  "notes": "Progresión: aumentar peso 5% cada semana si completas todas las repeticiones"
}`;

      const response = await fetch(`${litellmUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer placeholder',
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0.7,
          max_tokens: 3000,
          response_format: { type: 'json_object' },
          metadata: { tenant_id: tenantId, agent: 'routine-generator' },
        }),
      });

      const data = await response.json();
      return JSON.parse(data.choices[0]?.message?.content || '{}');
    });

    // ── Guardar resultado ────────────────────────────────────
    await step.run('save', async () => {
      console.log(JSON.stringify({
        event: 'routine_generated',
        tenantId,
        userId: sanitized.userId,
        daysCount: routine.routine?.length || 0,
        timestamp: new Date().toISOString(),
      }));
      return { status: 'saved' };
    });

    return {
      success: true,
      routine: routine.routine,
      notes: routine.notes,
    };
  }
);
