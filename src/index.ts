// ──────────────────────────────────────────────────────────────
// Agent Platform — Fastify API + Inngest
// ──────────────────────────────────────────────────────────────

import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { serve } from 'inngest/fastify';
import dotenv from 'dotenv';

import { inngest } from './inngest/client';
import { generateContentAgent, batchProcessAgent } from './inngest/agent-workflow';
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
      litellm: 'check-manually', // TODO: health check de LiteLLM
    },
  };
});

// ── Inngest Endpoints ────────────────────────────────────────

fastify.register(serve, {
  client: inngest,
  functions: [generateContentAgent, batchProcessAgent],
});

// ── API Endpoints ────────────────────────────────────────────

// POST /api/agents/execute — Ejecutar un agente
fastify.post<{
  Body: {
    tenantId: string;
    agentType: string;
    input: Record<string, unknown>;
  };
}>('/api/agents/execute', async (request, reply) => {
  const { tenantId, agentType, input } = request.body;

  // Sanitizar input antes de loggear
  const sanitized = filterPII(JSON.stringify(input));
  logPIIDetection(sanitized.masksFound, { tenantId });

  // Disparar workflow en Inngest
  const result = await inngest.send({
    name: 'agent/generate-content',
    data: {
      tenantId,
      type: agentType as any,
      input: JSON.parse(sanitized.filteredText),
    },
  });

  return reply.status(202).send({
    status: 'accepted',
    runId: result.ids[0],
    message: 'Workflow iniciado',
  });
});

// POST /api/agents/batch — Procesar múltiples items
fastify.post<{
  Body: {
    tenantId: string;
    items: Array<{
      id: string;
      type: string;
      payload: Record<string, unknown>;
    }>;
  };
}>('/api/agents/batch', async (request, reply) => {
  const { tenantId, items } = request.body;

  const result = await inngest.send({
    name: 'agent/batch-process',
    data: { tenantId, items },
  });

  return reply.status(202).send({
    status: 'accepted',
    runId: result.ids[0],
    itemCount: items.length,
  });
});

// GET /api/agents — Listar agentes disponibles
fastify.get('/api/agents', async () => {
  return {
    agents: [
      { type: 'routine', name: 'Generador de Rutinas', description: 'Genera planes de entrenamiento personalizados' },
      { type: 'analysis', name: 'Analista de Progreso', description: 'Analiza datos y entrega insights' },
      { type: 'message', name: 'Comunicador', description: 'Redacta mensajes personalizados' },
      { type: 'post', name: 'Content Creator', description: 'Genera contenido para redes sociales' },
    ],
  };
});

// POST /api/pii/scan — Escanear texto en busca de PII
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
┌─────────────────────────────────────────────────────────┐
│  🚀 Agent Platform                                     │
│                                                         │
│  API:       http://localhost:${port}                     │
│  Inngest:   http://localhost:8288                        │
│  LiteLLM:   http://localhost:4000                        │
│  Grafana:   http://localhost:3001                        │
│  Health:    http://localhost:${port}/health               │
└─────────────────────────────────────────────────────────┘
    `);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
