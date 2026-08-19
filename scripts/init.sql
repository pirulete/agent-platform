-- ──────────────────────────────────────────────────────────────
-- Agent Platform — Initial Database Setup
-- ──────────────────────────────────────────────────────────────

-- Extensiones útiles
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- Las tablas se crean via Drizzle migrations (npm run db:generate && npm run db:migrate)
-- Este script solo crea extensiones y datos iniciales

-- Tenant demo para pruebas
INSERT INTO tenants (id, name, slug, config, active)
VALUES (
  'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  'Tenant Demo',
  'demo',
  '{"features": ["routines", "analysis", "communication", "content"], "llm_budget_monthly": 100}',
  true
) ON CONFLICT DO NOTHING;

-- Agente demo
INSERT INTO agents (id, tenant_id, name, type, description, config, active)
VALUES (
  'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a22',
  'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  'Generador Demo',
  'routine',
  'Agente de ejemplo para generar rutinas',
  '{"model": "gpt-4o-mini", "temperature": 0.7}',
  true
) ON CONFLICT DO NOTHING;
