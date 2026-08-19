// ──────────────────────────────────────────────────────────────
// Agent Platform — Fastify API + Inngest + All Agents
// ──────────────────────────────────────────────────────────────

import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { serve } from 'inngest/fastify';
import dotenv from 'dotenv';

import { inngest } from './inngest/client';
import { generateContentAgent, batchProcessAgent } from './inngest/agent-workflow';
import {
  routineGeneratorAgent,
  progressAnalystAgent,
  smartCommunicatorAgent,
  contentCreatorAgent,
  paymentReconcilerAgent,
  codeReviewerAgent,
} from './agents';
import { filterPII, logPIIDetection } from './middleware/pii-filter';
import { checkDatabase } from './db';

dotenv.config();

// ── Fastify Instance ─────────────────────────────────────────

const fastify = Fastify({
  logger: {
    level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
    transport: process.env.NODE_ENV !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  },
});

// ── Plugins ──────────────────────────────────────────────────

await fastify.register(cors, {
  origin: process.env.NODE_ENV === 'production' ? false : true,
});

await fastify.register(rateLimit, {
  max: 100,
  timeWindow: '1 minute',
});

// ── Health Check ─────────────────────────────────────────────

fastify.get('/health', async () => {
  const dbOk = await checkDatabase();
  return {
    status: dbOk ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    services: {
      database: dbOk ? 'up' : 'down',
      litellm: 'check-manually',
    },
  };
});

// ── Inngest Endpoints (todos los agentes) ────────────────────

fastify.register(serve, {
  client: inngest,
  functions: [
    // Genéricos
    generateContentAgent,
    batchProcessAgent,
    // Específicos
    routineGeneratorAgent,
    progressAnalystAgent,
    smartCommunicatorAgent,
    contentCreatorAgent,
    paymentReconcilerAgent,
    codeReviewerAgent,
  ],
});

// ── API: Listar Agentes ──────────────────────────────────────

fastify.get('/api/agents', async () => {
  return {
    agents: [
      {
        type: 'routine-generator',
        name: 'Generador de Rutinas',
        description: 'Genera planes de entrenamiento personalizados',
        event: 'agent/generate-routine',
      },
      {
        type: 'progress-analyst',
        name: 'Analista de Progreso',
        description: 'Analiza datos de progreso y entrega insights',
        event: 'agent/analyze-progress',
      },
      {
        type: 'smart-communicator',
        name: 'Comunicador Inteligente',
        description: 'Genera mensajes personalizados (email, WhatsApp, notificación)',
        event: 'agent/generate-message',
      },
      {
        type: 'content-creator',
        name: 'Content Creator',
        description: 'Genera contenido para redes sociales',
        event: 'agent/generate-content-post',
      },
      {
        type: 'payment-reconciler',
        name: 'Conciliador de Pagos',
        description: 'Concilia pagos y detecta anomalías',
        event: 'agent/reconcile-payments',
      },
      {
        type: 'code-reviewer',
        name: 'Code Reviewer',
        description: 'Revisa código y entrega feedback estructurado',
        event: 'agent/review-code',
      },
      {
        type: 'generate-content',
        name: 'Generador Genérico',
        description: 'Genera contenido personalizado para cualquier tipo',
        event: 'agent/generate-content',
      },
      {
        type: 'batch-process',
        name: 'Procesamiento Batch',
        description: 'Procesa múltiples items en paralelo',
        event: 'agent/batch-process',
      },
    ],
  };
});

// ── API: Ejecutar Agente ─────────────────────────────────────

fastify.post<{
  Body: {
    agent: string;
    tenantId: string;
    input: Record<string, unknown>;
  };
}>('/api/agents/execute', async (request, reply) => {
  const { agent, tenantId, input } = request.body;

  // Sanitizar input
  const sanitized = filterPII(JSON.stringify(input));
  logPIIDetection(sanitized.masksFound, { tenantId });

  // Mapear agente a evento
  const eventMap: Record<string, string> = {
    'routine-generator': 'agent/generate-routine',
    'progress-analyst': 'agent/analyze-progress',
    'smart-communicator': 'agent/generate-message',
    'content-creator': 'agent/generate-content-post',
    'payment-reconciler': 'agent/reconcile-payments',
    'code-reviewer': 'agent/review-code',
    'generate-content': 'agent/generate-content',
  };

  const eventName = eventMap[agent];
  if (!eventName) {
    return reply.status(400).send({
      error: `Agente '${agent}' no encontrado`,
      availableAgents: Object.keys(eventMap),
    });
  }

  const result = await inngest.send({
    name: eventName as any,
    data: {
      tenantId,
      input: JSON.parse(sanitized.filteredText),
    },
  });

  return reply.status(202).send({
    status: 'accepted',
    agent,
    runId: result.ids[0],
    event: eventName,
  });
});

// ── API: PII Scan ────────────────────────────────────────────

fastify.post<{
  Body: { text: string };
}>('/api/pii/scan', async (request, reply) => {
  const result = filterPII(request.body.text);
  return {
    hasPII: result.hasPII,
    masksFound: result.masksFound,
    filteredText: result.filteredText,
  };
});

// ── API: Batch Execute ───────────────────────────────────────

fastify.post<{
  Body: {
    tenantId: string;
    items: Array<{
      agent: string;
      payload: Record<string, unknown>;
    }>;
  };
}>('/api/agents/batch', async (request, reply) => {
  const { tenantId, items } = request.body;

  const result = await inngest.send({
    name: 'agent/batch-process',
    data: {
      tenantId,
      items: items.map((item, idx) => ({
        id: `batch-${idx}-${Date.now()}`,
        type: item.agent,
        payload: item.payload,
      })),
    },
  });

  return reply.status(202).send({
    status: 'accepted',
    runId: result.ids[0],
    itemCount: items.length,
  });
});

// ── Graceful Shutdown ────────────────────────────────────────

const shutdown = async (signal: string) => {
  fastify.log.info(`Recibido ${signal}, cerrando servidor...`);
  await fastify.close();
  process.exit(0);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ── Start ────────────────────────────────────────────────────

const start = async () => {
  try {
    const port = parseInt(process.env.PORT || '3000', 10);
    await fastify.listen({ port, host: '0.0.0.0' });

    console.log(`
┌─────────────────────────────────────────────────────────────┐
│  🤖 Agent Platform                                         │
│                                                             │
│  API:       http://localhost:${port}                        │
│  Agents:    http://localhost:${port}/api/agents             │
│  Inngest:   http://localhost:8288                            │
│  LiteLLM:   http://localhost:4000                            │
│  Grafana:   http://localhost:3001                            │
│  Health:    http://localhost:${port}/health                  │
└─────────────────────────────────────────────────────────────┘

Agents disponibles:
  • routine-generator   — Genera rutinas de entrenamiento
  • progress-analyst    — Analiza progreso de usuarios
  • smart-communicator  — Genera mensajes personalizados
  • content-creator     — Crea contenido para redes
  • payment-reconciler  — Concilia pagos y detecta anomalías
  • code-reviewer       — Revisa código y da feedback
    `);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
