// findings.service.ts — finding do dev đề xuất khi tài liệu thiếu/sai/xung đột.
// Dev không sửa tài liệu; BA trả lời qua CLI/web, hoặc release mới đóng finding.
// Chú ý: tsx/esbuild không emit design:paramtypes — mọi inject phải có @Inject tường minh.
import { Inject, Injectable } from "@nestjs/common";
import { DbService, nowIso } from "./db.ts";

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
  options_json: string[];
  quote: string | null;
  against: string | null;
  evidence: string | null;
  status: string;
  answer: string | null;
  created_at: Date;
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
    options: r.options_json,
    quote: r.quote,
    against: r.against,
    evidence: r.evidence,
    status: r.status,
    answer: r.answer,
    createdAt: new Date(r.created_at).toISOString(),
  };
}

const FINDING_SELECT = `
SELECT f.*, t.code AS task_code, d.code AS document_code
FROM findings f
JOIN tasks t ON t.id = f.task_id
LEFT JOIN documents d ON d.id = f.document_id`;

@Injectable()
export class FindingsService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async propose(input: {
    taskId: string;
    documentId?: string;
    section: string;
    kind: "missing" | "wrong" | "conflict";
    description: string;
    options: string[];
    quote?: string;
    against?: string;
    evidence?: string;
  }): Promise<Finding> {
    const now = nowIso();
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO findings (task_id, document_id, section, kind, description, options_json, quote, against, evidence, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $10)
       RETURNING id`,
      [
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
      ],
    );
    return this.get(row!.id) as Promise<Finding>;
  }

  async get(id: number): Promise<Finding | null> {
    const row = await this.db.one<FindingRow>(`${FINDING_SELECT} WHERE f.id = $1`, [id]);
    return row ? rowToFinding(row) : null;
  }

  async list(filter: { taskId?: string; status?: string } = {}): Promise<Finding[]> {
    const conds: string[] = [];
    const args: unknown[] = [];
    if (filter.taskId) {
      args.push(filter.taskId);
      conds.push(`f.task_id = $${args.length}`);
    }
    if (filter.status) {
      args.push(filter.status);
      conds.push(`f.status = $${args.length}`);
    }
    const where = conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
    const rows = await this.db.all<FindingRow>(`${FINDING_SELECT}${where} ORDER BY f.id`, args);
    return rows.map(rowToFinding);
  }

  async answer(id: number, answer: string): Promise<Finding> {
    await this.db.query(
      `UPDATE findings SET status = 'answered', answer = $1, updated_at = $2 WHERE id = $3`,
      [answer, nowIso(), id],
    );
    const f = await this.get(id);
    if (!f) throw new Error(`finding ${id} not found`);
    return f;
  }

  async reject(id: number, note?: string): Promise<Finding> {
    await this.db.query(
      `UPDATE findings SET status = 'rejected', answer = $1, updated_at = $2 WHERE id = $3`,
      [note ?? null, nowIso(), id],
    );
    const f = await this.get(id);
    if (!f) throw new Error(`finding ${id} not found`);
    return f;
  }

  // Khi một document release bản mới: finding đang mở trỏ vào section đã đổi thì đóng,
  // và task của finding đó chuyển baseline lên release mới.
  async closeForRelease(documentId: string, changedAnchors: string[]): Promise<number> {
    if (changedAnchors.length === 0) return 0;
    const rows = await this.db.all<{ id: number; task_id: string }>(
      `SELECT id, task_id FROM findings
       WHERE document_id = $1 AND status IN ('open', 'answered') AND section = ANY($2)`,
      [documentId, changedAnchors],
    );
    if (rows.length === 0) return 0;
    const now = nowIso();
    const taskIds = new Set<string>();
    for (const r of rows) {
      await this.db.query(`UPDATE findings SET status = 'closed', updated_at = $1 WHERE id = $2`, [
        now,
        r.id,
      ]);
      taskIds.add(r.task_id);
    }
    const latest = await this.db.one<{ v: number | null }>(
      `SELECT MAX(version) AS v FROM releases WHERE document_id = $1`,
      [documentId],
    );
    if (latest?.v != null) {
      for (const taskId of taskIds) {
        const row = await this.db.one<{ baseline_json: Record<string, number | null> }>(
          `SELECT baseline_json FROM tasks WHERE id = $1`,
          [taskId],
        );
        if (!row) continue;
        const baseline = row.baseline_json ?? {};
        baseline[documentId] = latest.v;
        await this.db.query(`UPDATE tasks SET baseline_json = $1, updated_at = $2 WHERE id = $3`, [
          JSON.stringify(baseline),
          now,
          taskId,
        ]);
      }
    }
    return rows.length;
  }
}
