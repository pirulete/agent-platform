# 🤖 Agent Platform

Plataforma agéntica genérica para orquestar agentes de IA en producción.

## Stack

- **API:** Fastify + TypeScript
- **Orquestador:** Inngest (durable execution)
- **LLM Gateway:** LiteLLM (multi-provider + PII masking)
- **Database:** PostgreSQL + Drizzle ORM
- **Observabilidad:** Grafana + Prometheus

## Quick Start

### 1. Clonar e instalar

```bash
git clone <repo-url> agent-platform
cd agent-platform
npm install
```

### 2. Configurar variables de entorno

```bash
cp .env.example .env
# Editar .env con tus API keys
```

### 3. Levantar infraestructura

```bash
docker compose up -d
```

Esto levanta:
- PostgreSQL (:5432)
- LiteLLM Proxy (:4000)
- Inngest Dev Server (:8288)
- Grafana (:3001)
- Prometheus (:9090)

### 4. Generar y aplicar migraciones

```bash
npm run db:generate
npm run db:migrate
npm run db:seed  # Datos demo
```

### 5. Iniciar la API

```bash
npm run dev
```

### 6. Probar

```bash
# Health check
curl http://localhost:3000/health

# Ejecutar agente
curl -X POST http://localhost:3000/api/agents/execute \
  -H "Content-Type: application/json" \
  -d '{
    "tenantId": "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11",
    "agentType": "routine",
    "input": { "rut": "12.345.678-K", "nombre": "Juan Pérez" }
  }'

# Escanear PII
curl -X POST http://localhost:3000/api/pii/scan \
  -H "Content-Type: application/json" \
  -d '{"text": "Mi RUT es 12.345.678-K y mi email es juan@test.com"}'
```

## Estructura del Proyecto

```
agent-platform/
├── docker-compose.yml          # Infraestructura local
├── config/
│   ├── litellm-config.yaml     # Configuración LiteLLM
│   └── prometheus.yml          # Métricas
├── scripts/
│   └── init.sql                # Datos iniciales
├── src/
│   ├── index.ts                # Fastify API principal
│   ├── db/
│   │   ├── schema.ts           # Drizzle schema
│   │   └── index.ts            # Conexión DB
│   ├── inngest/
│   │   ├── client.ts           # Cliente Inngest
│   │   └── agent-workflow.ts   # Workflows de agentes
│   └── middleware/
│       └── pii-filter.ts       # Filtro PII Chile
├── package.json
└── tsconfig.json
```

## Endpoints

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/health` | Health check |
| POST | `/api/agents/execute` | Ejecutar un agente |
| POST | `/api/agents/batch` | Procesar múltiples items |
| GET | `/api/agents` | Listar agentes disponibles |
| POST | `/api/pii/scan` | Escanear texto en busca de PII |

## Dashboards

- **Inngest Dev:** http://localhost:8288 — Ver workflows paso a paso
- **Grafana:** http://localhost:3001 (admin/admin) — Métricas
- **Prometheus:** http://localhost:9090 — Scrape targets

## PII Masking (Ley 21.719)

El sistema enmascara automáticamente:
- **RUT** chileno → `[RUT_PROTEGIDO]`
- **Emails** → `[EMAIL_PROTEGIDO]`
- **Teléfonos CL** → `[TELEFONO_PROTEGIDO]`
- **Tarjetas** → `[TARJETA_PROTEGIDA]`
- **Cuentas bancarias** → `[CUENTA_PROTEGIDA]`

## Crear un Nuevo Agente

1. Crear workflow en `src/inngest/`
2. Registrar en `src/index.ts`
3. Agregar tipo en `src/inngest/client.ts`

```typescript
// Ejemplo: src/inngest/my-agent.ts
import { inngest } from './client';

export const myAgent = inngest.createFunction(
  { id: 'my-agent', name: 'Mi Agente' },
  { event: 'agent/my-event' },
  async ({ event, step }) => {
    // Tu lógica aquí
    const result = await step.run('do-something', async () => {
      return { hello: 'world' };
    });
    return result;
  }
);
```

## Próximos Pasos

- [ ] Conectar con sistema externo vía MCP
- [ ] Agregar autenticación (API keys por tenant)
- [ ] Implementar rate limiting por tenant
- [ ] Dashboard de costos por tenant
- [ ] Alertas de presupuesto LLM
