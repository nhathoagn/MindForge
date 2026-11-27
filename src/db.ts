// db.ts — mở database SQLite duy nhất của project, tạo schema, migrate.
// Mọi truy vấn SQL nằm trong các module domain; file này chỉ lo kết nối và schema.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export function defaultDbPath(): string {
  return join(homedir(), ".mindforge", "mindforge.db");
}

let cached: DatabaseSync | null = null;
let cachedPath: string | null = null;

export function openDb(path?: string): DatabaseSync {
  const dbPath = path ?? process.env.MF_DB ?? defaultDbPath();
  if (cached && cachedPath === dbPath) return cached;
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(db);
  cached = db;
  cachedPath = dbPath;
  return db;
}

function migrate(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'design' CHECK (type IN ('design', 'common')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  creator TEXT,
  source_path TEXT,
  draft_snapshot TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents(id),
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  sections_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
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
  baseline_json TEXT NOT NULL DEFAULT '{}',
  next_step TEXT,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  payload_json TEXT NOT NULL,
  hash TEXT NOT NULL,
  risk TEXT NOT NULL,
  assessed_risk TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'superseded')),
  decided_by TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS evidences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  commit_sha TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  document_id TEXT REFERENCES documents(id),
  section TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('missing', 'wrong', 'conflict')),
  description TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  quote TEXT,
  against TEXT,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'rejected', 'closed')),
  answer TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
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

CREATE VIRTUAL TABLE IF NOT EXISTS fts_index USING fts5(
  document_id UNINDEXED,
  anchor UNINDEXED,
  document_code,
  section_title,
  content,
  tokenize = 'trigram'
);
`);
}

export function nowIso(): string {
  return new Date().toISOString();
}
