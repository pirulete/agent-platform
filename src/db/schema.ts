// ──────────────────────────────────────────────────────────────
// Database Schema — Agent Platform (Drizzle ORM + PostgreSQL)
// ──────────────────────────────────────────────────────────────

import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  decimal,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ── Tenants (multi-tenancy) ──────────────────────────────────
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 255 }).notNull(),
    slug: varchar('slug', { length: 100 }).notNull(),
    config: jsonb('config').$type<{
      branding?: { logo?: string; colors?: Record<string, string> };
      features?: string[];
      llm_budget_monthly?: number;
    }>(),
    active: boolean('active').default(true),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    uniqueIndex('tenants_slug_idx').on(table.slug),
  ]
);

// ── Usuarios ─────────────────────────────────────────────────
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    email: varchar('email', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }),
    role: varchar('role', { length: 50 }).default('user'), // user, admin, agent
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('users_tenant_idx').on(table.tenantId),
    uniqueIndex('users_email_tenant_idx').on(table.email, table.tenantId),
  ]
);

// ── Agentes ──────────────────────────────────────────────────
export const agents = pgTable(
  'agents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    name: varchar('name', { length: 100 }).notNull(),
    type: varchar('type', { length: 50 }).notNull(), // generator, analyst, communicator, content
    description: text('description'),
    config: jsonb('config').$type<{
      model?: string;
      systemPrompt?: string;
      temperature?: number;
      maxTokens?: number;
      tools?: string[];
    }>(),
    active: boolean('active').default(true),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    index('agents_tenant_idx').on(table.tenantId),
    index('agents_type_idx').on(table.type),
  ]
);

// ── Workflows (Inngest executions) ───────────────────────────
export const workflows = pgTable(
  'workflows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id),
    inngestRunId: varchar('inngest_run_id', { length: 255 }),
    event: varchar('event', { length: 255 }).notNull(),
    status: varchar('status', { length: 50 }).default('pending'), // pending, running, completed, failed
    input: jsonb('input'),
    output: jsonb('output'),
    error: text('error'),
    startedAt: timestamp('started_at'),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('workflows_tenant_idx').on(table.tenantId),
    index('workflows_agent_idx').on(table.agentId),
    index('workflows_status_idx').on(table.status),
  ]
);

// ── Audit Logs (Ley 21.719) ─────────────────────────────────
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    userId: uuid('user_id').references(() => users.id),
    agentId: uuid('agent_id').references(() => agents.id),
    action: varchar('action', { length: 100 }).notNull(),
    resource: varchar('resource', { length: 100 }),
    resourceId: varchar('resource_id', { length: 255 }),
    details: jsonb('details'),
    ipAddress: varchar('ip_address', { length: 45 }),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('audit_tenant_idx').on(table.tenantId),
    index('audit_created_idx').on(table.createdAt),
    index('audit_action_idx').on(table.action),
  ]
);

// ── LLM Usage (cost tracking por tenant) ────────────────────
export const llmUsage = pgTable(
  'llm_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    agentId: uuid('agent_id').references(() => agents.id),
    workflowId: uuid('workflow_id').references(() => workflows.id),
    model: varchar('model', { length: 100 }).notNull(),
    provider: varchar('provider', { length: 50 }),
    promptTokens: integer('prompt_tokens').default(0),
    completionTokens: integer('completion_tokens').default(0),
    totalTokens: integer('total_tokens').default(0),
    costUsd: decimal('cost_usd', { precision: 10, scale: 6 }),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('usage_tenant_idx').on(table.tenantId),
    index('usage_created_idx').on(table.createdAt),
    index('usage_model_idx').on(table.model),
  ]
);

// ── PII Masks (registro de qué se enmascaró) ────────────────
export const piiMasks = pgTable(
  'pii_masks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workflowId: uuid('workflow_id').references(() => workflows.id),
    originalType: varchar('original_type', { length: 50 }).notNull(), // RUT, EMAIL, CARD, PHONE
    maskedValue: varchar('masked_value', { length: 255 }).notNull(),
    context: text('context'), // dónde apareció
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('pii_workflow_idx').on(table.workflowId),
  ]
);
