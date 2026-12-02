// db.ts — kết nối PostgreSQL duy nhất của project và migration additive.
// Migration chỉ CREATE IF NOT EXISTS / CREATE EXTENSION — không bao giờ drop hay xoá dữ liệu.
// Connection: MF_DATABASE_URL hoặc postgres://postgres:postgres@localhost:15432/mindforge
import { Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { Pool, types, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

// BIGINT (plan/evidence/finding id) về number thay vì string — id nhỏ, không tràn
types.setTypeParser(20, (v) => parseInt(v, 10));

export function defaultDatabaseUrl(): string {
  return "postgres://postgres:postgres@localhost:15432/mindforge";
}

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private pool: Pool | null = null;

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async init(): Promise<void> {
    if (this.pool) return;
    this.pool = new Pool({
      connectionString: process.env.MF_DATABASE_URL ?? defaultDatabaseUrl(),
    });
    await migrate(this.pool);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool?.end();
    this.pool = null;
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    if (!this.pool) await this.init();
    return this.pool!.query<T>(text, params);
  }

  async one<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<T | null> {
    const res = await this.query<T>(text, params);
    return res.rows[0] ?? null;
  }

  async all<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.query<T>(text, params);
    return res.rows;
  }

  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool) await this.init();
    const client = await this.pool!.connect();
    try {
      await client.query("BEGIN");
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}

async function migrate(pool: Pool): Promise<void> {
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  await pool.query(`
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'design' CHECK (type IN ('design', 'common')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  creator TEXT,
  source_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS releases (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  sections_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, version)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  intent TEXT NOT NULL,
  assignee TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'in_progress', 'in_review', 'done')),
  due TEXT,
  issue TEXT,
  gate_policy TEXT NOT NULL DEFAULT 'reviewer'
    CHECK (gate_policy IN ('assignee', 'reviewer')),
  review_url_prefix TEXT,
  baseline_json JSONB NOT NULL DEFAULT '{}',
  next_step TEXT,
  result_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS task_scopes (
  task_id TEXT NOT NULL REFERENCES tasks(id),
  kind TEXT NOT NULL CHECK (kind IN ('document', 'screen')),
  target_code TEXT NOT NULL,
  PRIMARY KEY (task_id, kind, target_code)
);

CREATE TABLE IF NOT EXISTS task_blockers (
  task_id TEXT NOT NULL REFERENCES tasks(id),
  blocker_id TEXT NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (task_id, blocker_id)
);

CREATE TABLE IF NOT EXISTS plans (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  payload_json JSONB NOT NULL,
  hash TEXT NOT NULL,
  risk TEXT NOT NULL,
  assessed_risk TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  decided_by TEXT,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS evidences (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  plan_id BIGINT NOT NULL REFERENCES plans(id),
  commit_sha TEXT,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS findings (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  document_id TEXT REFERENCES documents(id),
  section TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('missing', 'wrong', 'conflict')),
  description TEXT NOT NULL,
  options_json JSONB NOT NULL DEFAULT '[]',
  quote TEXT,
  against TEXT,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'rejected', 'closed')),
  answer TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS screens (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'detail' CHECK (type IN ('detail', 'list', 'report', 'input')),
  module TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deprecated')),
  parent_id TEXT REFERENCES screens(id),
  ui_link TEXT,
  ui_image_path TEXT,
  is_entry BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transitions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_screen TEXT NOT NULL REFERENCES screens(code),
  to_screen TEXT NOT NULL REFERENCES screens(code),
  trigger TEXT,
  condition TEXT,
  kind TEXT,
  role TEXT NOT NULL DEFAULT 'main' CHECK (role IN ('main', 'side')),
  UNIQUE (from_screen, to_screen, trigger)
);

CREATE TABLE IF NOT EXISTS screen_documents (
  screen_code TEXT NOT NULL,
  document_code TEXT NOT NULL,
  PRIMARY KEY (screen_code, document_code)
);

CREATE TABLE IF NOT EXISTS fts_sections (
  document_id TEXT NOT NULL,
  document_code TEXT NOT NULL,
  title TEXT NOT NULL,
  anchor TEXT NOT NULL,
  section_title TEXT NOT NULL,
  content TEXT NOT NULL,
  PRIMARY KEY (document_id, anchor)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer'
    CHECK (role IN ('admin', 'ba', 'reviewer', 'dev', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`);

  await pool.query(`
CREATE INDEX IF NOT EXISTS fts_sections_content_trgm ON fts_sections USING gin (content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS fts_sections_title_trgm ON fts_sections USING gin (section_title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS api_tokens_user_id_idx ON api_tokens (user_id);
`);
}

export function nowIso(): string {
  return new Date().toISOString();
}
