// ──────────────────────────────────────────────────────────────
// Inngest Client — Configuración del motor de workflows
// ──────────────────────────────────────────────────────────────

import { Inngest } from 'inngest';

export const inngest = new Inngest({
  id: 'agent-platform',
  name: 'Agent Platform',
  // En producción, descomentar:
  // eventKey: process.env.INNGEST_EVENT_KEY,
});

// ── Eventos del sistema ──────────────────────────────────────
// Definir los tipos de eventos que los agentes pueden procesar

export interface AgentEvents {
  'agent/execute': {
    data: {
      tenantId: string;
      agentId: string;
      agentType: string;
      input: Record<string, unknown>;
    };
  };
  'agent/generate-content': {
    data: {
      tenantId: string;
      type: 'routine' | 'analysis' | 'message' | 'post';
      input: Record<string, unknown>;
    };
  };
  'agent/batch-process': {
    data: {
      tenantId: string;
      items: Array<{
        id: string;
        type: string;
        payload: Record<string, unknown>;
      }>;
    };
  };
}
