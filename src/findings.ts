// findings.ts — finding do dev đề xuất khi tài liệu thiếu/sai/xung đột.
// Dev không sửa tài liệu; BA trả lời qua CLI, hoặc release mới đóng finding.
import type { DatabaseSync } from "node:sqlite";
import { nowIso } from "./db.ts";

export interface Finding {
  id: number;
  taskId: string;
  taskCode: string;
  documentId: string | null;
  documentCode: string | null;
  section: string;
  kind: string;
  description: string;
  options: string[];
  quote: string | null;
  against: string | null;
  evidence: string | null;
  status: string;
  answer: string | null;
  createdAt: string;
}

interface FindingRow {
  id: number;
  task_id: string;
  task_code: string;
  document_id: string | null;
  document_code: string | null;
  section: string;
  kind: string;
  description: string;
  options_json: string;
  quote: string | null;
  against: string | null;
  evidence: string | null;
  status: string;
  answer: string | null;
  created_at: string;
}

function rowToFinding(r: FindingRow): Finding {
  return {
    id: r.id,
    taskId: r.task_id,
    taskCode: r.task_code,
    documentId: r.document_id,
    documentCode: r.document_code,
    section: r.section,
    kind: r.kind,
    description: r.description,
    options: JSON.parse(r.options_json) as string[],
    quote: r.quote,
    against: r.against,
    evidence: r.evidence,
    status: r.status,
    answer: r.answer,
    createdAt: r.created_at,
  };
}

const FINDING_SELECT = `
SELECT f.*, t.code AS task_code, d.code AS document_code
FROM findings f
JOIN tasks t ON t.id = f.task_id
LEFT JOIN documents d ON d.id = f.document_id`;

export function proposeFinding(
  db: DatabaseSync,
  input: {
    taskId: string;
    documentId?: string;
    section: string;
    kind: "missing" | "wrong" | "conflict";
    description: string;
    options: string[];
    quote?: string;
    against?: string;
    evidence?: string;
  },
): Finding {
  const now = nowIso();
  const stmt = db.prepare(
    `INSERT INTO findings (task_id, document_id, section, kind, description, options_json, quote, against, evidence, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  );
  const res = stmt.run(
    input.taskId,
    input.documentId ?? null,
    input.section,
    input.kind,
    input.description,
    JSON.stringify(input.options),
    input.quote ?? null,
    input.against ?? null,
    input.evidence ?? null,
    now,
    now,
  );
  return getFinding(db, Number(res.lastInsertRowid))!;
}

export function getFinding(db: DatabaseSync, id: number): Finding | null {
  const row = db.prepare(`${FINDING_SELECT} WHERE f.id = ?`).get(id) as FindingRow | undefined;
  return row ? rowToFinding(row) : null;
}

export function listFindings(
  db: DatabaseSync,
  filter: { taskId?: string; status?: string } = {},
): Finding[] {
  const conds: string[] = [];
  const args: string[] = [];
  if (filter.taskId) {
    conds.push("f.task_id = ?");
    args.push(filter.taskId);
  }
  if (filter.status) {
    conds.push("f.status = ?");
    args.push(filter.status);
  }
  const where = conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
  const rows = db.prepare(`${FINDING_SELECT}${where} ORDER BY f.id`).all(...args) as unknown as FindingRow[];
  return rows.map(rowToFinding);
}

export function answerFinding(db: DatabaseSync, id: number, answer: string): Finding {
  db.prepare(
    `UPDATE findings SET status = 'answered', answer = ?, updated_at = ? WHERE id = ?`,
  ).run(answer, nowIso(), id);
  const f = getFinding(db, id);
  if (!f) throw new Error(`finding ${id} not found`);
  return f;
}

export function rejectFinding(db: DatabaseSync, id: number, note?: string): Finding {
  db.prepare(
    `UPDATE findings SET status = 'rejected', answer = ?, updated_at = ? WHERE id = ?`,
  ).run(note ?? null, nowIso(), id);
  const f = getFinding(db, id);
  if (!f) throw new Error(`finding ${id} not found`);
  return f;
}

// Khi một document release bản mới: finding đang mở trỏ vào section đã đổi thì đóng,
// và task của finding đó chuyển baseline lên release mới (task "moves to the new release").
// Trả về số finding đã đóng. `changedAnchors` là anchor có hash khác bản trước.
export function closeFindingsForRelease(
  db: DatabaseSync,
  documentId: string,
  changedAnchors: string[],
): number {
  if (changedAnchors.length === 0) return 0;
  const placeholders = changedAnchors.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT id, task_id FROM findings
       WHERE document_id = ? AND status IN ('open', 'answered') AND section IN (${placeholders})`,
    )
    .all(documentId, ...changedAnchors) as { id: number; task_id: string }[];
  if (rows.length === 0) return 0;
  const now = nowIso();
  const closeStmt = db.prepare(
    `UPDATE findings SET status = 'closed', updated_at = ? WHERE id = ?`,
  );
  const taskIds = new Set<string>();
  for (const r of rows) {
    closeStmt.run(now, r.id);
    taskIds.add(r.task_id);
  }
  // Rebase các task đó lên release mới nhất của document này
  const latest = db
    .prepare(`SELECT MAX(version) AS v FROM releases WHERE document_id = ?`)
    .get(documentId) as { v: number | null };
  if (latest.v !== null) {
    for (const taskId of taskIds) {
      const row = db.prepare(`SELECT baseline_json FROM tasks WHERE id = ?`).get(taskId) as
        | { baseline_json: string }
        | undefined;
      if (!row) continue;
      const baseline = JSON.parse(row.baseline_json) as Record<string, number | null>;
      baseline[documentId] = latest.v;
      db.prepare(`UPDATE tasks SET baseline_json = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify(baseline),
        now,
        taskId,
      );
    }
  }
  return rows.length;
}
