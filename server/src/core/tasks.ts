// tasks.ts — máy trạng thái task có gate:
// open → in_progress (start_work) → plan pending → approved → evidence → in_review → done.
// Luật chặn: blockedBy chưa xong, scope chưa release, scope có release mới, outsideFiles ≠ ∅.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { nowIso } from "./db.ts";
import { documentByCode, latestRelease, releaseByVersion } from "./documents.ts";
import { parseMarkdown } from "./markdown.ts";
import { listFindings } from "./findings.ts";

export interface TaskRow {
  id: string;
  code: string;
  intent: string;
  assignee: string | null;
  status: string;
  due: string | null;
  issue: string | null;
  gate_policy: string;
  review_url_prefix: string | null;
  baseline_json: string;
  next_step: string | null;
  result_json: string | null;
  created_at: string;
  updated_at: string;
}

export function taskByCode(db: DatabaseSync, code: string): TaskRow | null {
  const row = db.prepare(`SELECT * FROM tasks WHERE code = ?`).get(code) as TaskRow | undefined;
  return row ?? null;
}

function scopeRows(db: DatabaseSync, taskId: string): { kind: string; target_code: string }[] {
  return db
    .prepare(`SELECT kind, target_code FROM task_scopes WHERE task_id = ? ORDER BY kind, target_code`)
    .all(taskId) as { kind: string; target_code: string }[];
}

function blockerRows(db: DatabaseSync, taskId: string): { blocker_id: string; code: string; status: string }[] {
  return db
    .prepare(
      `SELECT b.blocker_id, t.code, t.status FROM task_blockers b JOIN tasks t ON t.id = b.blocker_id WHERE b.task_id = ?`,
    )
    .all(taskId) as { blocker_id: string; code: string; status: string }[];
}

function baselineOf(task: TaskRow): Record<string, number | null> {
  return JSON.parse(task.baseline_json) as Record<string, number | null>;
}

// nextStep.actor: dev (agent làm việc qua MCP), reviewer (người duyệt qua CLI), ba, system.
export function deriveNextStep(db: DatabaseSync, task: TaskRow): { actor: string; action: string; detail: string } {
  if (task.status === "open") {
    return { actor: "dev", action: "start_work", detail: "load the work package and confirm readiness" };
  }
  if (task.status === "done") {
    return { actor: "system", action: "none", detail: "task is done" };
  }
  if (task.status === "in_review") {
    return { actor: "reviewer", action: "task done", detail: "review the result, then close or reopen" };
  }
  // in_progress
  const open = listFindings(db, { taskId: task.id, status: "open" });
  if (open.length) {
    return {
      actor: "ba",
      action: "finding answer",
      detail: `${open.length} open finding(s) wait for a decision`,
    };
  }
  const latest = latestPlan(db, task.id);
  if (!latest || latest.status === "rejected" || latest.status === "superseded") {
    return { actor: "dev", action: "submit_plan", detail: "no approved plan yet" };
  }
  if (latest.status === "pending") {
    return { actor: "reviewer", action: "approve plan", detail: `plan #${latest.id} waits for approval` };
  }
  // approved
  const ev = db
    .prepare(`SELECT COUNT(*) AS n FROM evidences WHERE task_id = ? AND plan_id = ?`)
    .get(task.id, latest.id) as { n: number };
  if (ev.n === 0) {
    return { actor: "dev", action: "submit_evidence", detail: `plan #${latest.id} approved; implement and submit evidence` };
  }
  return { actor: "dev", action: "report_review or report_result", detail: "evidence submitted; report the outcome" };
}

interface PlanRow {
  id: number;
  task_id: string;
  payload_json: string;
  hash: string;
  risk: string;
  assessed_risk: string;
  status: string;
  decided_by: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
}

function latestPlan(db: DatabaseSync, taskId: string): PlanRow | null {
  const row = db
    .prepare(`SELECT * FROM plans WHERE task_id = ? ORDER BY id DESC LIMIT 1`)
    .get(taskId) as PlanRow | undefined;
  return row ?? null;
}

export function createTask(
  db: DatabaseSync,
  input: {
    code?: string;
    intent: string;
    scopeDocuments?: string[];
    scopeScreens?: string[];
    assignee?: string;
    due?: string;
    issue?: string;
    gatePolicy?: "assignee" | "reviewer";
    reviewUrlPrefix?: string;
    blockedBy?: string[];
  },
): TaskRow {
  const now = nowIso();
  const id = randomUUID();
  const seq = db.prepare(`SELECT COUNT(*) AS n FROM tasks`).get() as { n: number };
  const code = input.code ?? `T-${String(seq.n + 1).padStart(3, "0")}`;
  if (taskByCode(db, code)) throw new Error(`task code already exists: ${code}`);

  // baseline: release mới nhất của từng document trong scope tại lúc tạo task
  const baseline: Record<string, number | null> = {};
  for (const docCode of input.scopeDocuments ?? []) {
    const doc = documentByCode(db, docCode);
    if (!doc) throw new Error(`scope document not found: ${docCode}`);
    baseline[doc.id] = latestRelease(db, doc.id)?.version ?? null;
  }

  db.prepare(
    `INSERT INTO tasks (id, code, intent, assignee, status, due, issue, gate_policy, review_url_prefix, baseline_json, next_step, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, NULL, ?, ?)`,
  ).run(
    id,
    code,
    input.intent,
    input.assignee ?? null,
    input.due ?? null,
    input.issue ?? null,
    input.gatePolicy ?? "reviewer",
    input.reviewUrlPrefix ?? null,
    JSON.stringify(baseline),
    now,
    now,
  );
  const insScope = db.prepare(
    `INSERT INTO task_scopes (task_id, kind, target_code) VALUES (?, ?, ?)`,
  );
  for (const docCode of input.scopeDocuments ?? []) insScope.run(id, "document", docCode);
  for (const scr of input.scopeScreens ?? []) insScope.run(id, "screen", scr);
  const insBlock = db.prepare(
    `INSERT INTO task_blockers (task_id, blocker_id) VALUES (?, ?)`,
  );
  for (const blockerCode of input.blockedBy ?? []) {
    const blocker = taskByCode(db, blockerCode);
    if (!blocker) throw new Error(`blocker task not found: ${blockerCode}`);
    insBlock.run(id, blocker.id);
  }
  return taskByCode(db, code)!;
}

export function addBlocker(db: DatabaseSync, taskCode: string, blockerCode: string): void {
  const task = taskByCode(db, taskCode);
  const blocker = taskByCode(db, blockerCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);
  if (!blocker) throw new Error(`blocker task not found: ${blockerCode}`);
  db.prepare(`INSERT OR IGNORE INTO task_blockers (task_id, blocker_id) VALUES (?, ?)`).run(
    task.id,
    blocker.id,
  );
}

interface ScopeCheck {
  blockedBy: { code: string; status: string }[];
  unreleasedDocuments: string[];
  changedScopes: { documentCode: string; baseline: number | null; latest: number }[];
  missingDocuments: string[];
}

export function checkReadiness(db: DatabaseSync, task: TaskRow): ScopeCheck {
  const baseline = baselineOf(task);
  const out: ScopeCheck = {
    blockedBy: blockerRows(db, task.id).filter((b) => b.status !== "done"),
    unreleasedDocuments: [],
    changedScopes: [],
    missingDocuments: [],
  };
  for (const scope of scopeRows(db, task.id)) {
    if (scope.kind !== "document") continue;
    const doc = documentByCode(db, scope.target_code);
    if (!doc) {
      out.missingDocuments.push(scope.target_code);
      continue;
    }
    const latest = latestRelease(db, doc.id);
    const baseVersion = baseline[doc.id];
    if (!latest) {
      out.unreleasedDocuments.push(scope.target_code);
    } else if (baseVersion !== null && baseVersion !== undefined && latest.version > baseVersion) {
      out.changedScopes.push({
        documentCode: scope.target_code,
        baseline: baseVersion,
        latest: latest.version,
      });
    }
  }
  return out;
}

function taskSummary(db: DatabaseSync, task: TaskRow) {
  const readiness = checkReadiness(db, task);
  const openFindings = listFindings(db, { taskId: task.id, status: "open" }).length;
  return {
    code: task.code,
    intent: task.intent,
    status: task.status,
    assignee: task.assignee,
    due: task.due,
    issue: task.issue,
    scopes: scopeRows(db, task.id),
    nextStep: deriveNextStep(db, task),
    blockedBy: readiness.blockedBy,
    unreleasedDocuments: readiness.unreleasedDocuments,
    changedScopes: readiness.changedScopes,
    waitingForDocument: readiness.unreleasedDocuments.length > 0,
    needsReview: readiness.changedScopes.length > 0,
    openFindings,
  };
}

export function getMyTasks(db: DatabaseSync): { tasks: object[] } {
  const rows = db
    .prepare(`SELECT * FROM tasks WHERE status != 'done' ORDER BY created_at`)
    .all() as unknown as TaskRow[];
  const summaries = rows.map((t) => taskSummary(db, t));
  // task không bị chặn lên trước, task bị chặn xuống sau
  summaries.sort((a, b) => a.blockedBy.length - b.blockedBy.length);
  return { tasks: summaries };
}

export function getTask(db: DatabaseSync, code: string) {
  const task = taskByCode(db, code);
  if (!task) throw new Error(`task not found: ${code}`);
  return {
    ...taskSummary(db, task),
    gatePolicy: task.gate_policy,
    baseline: baselineOf(task),
    findings: listFindings(db, { taskId: task.id }),
  };
}

export function startWork(
  db: DatabaseSync,
  input: { taskCode: string; section?: string },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  if (task.status === "done") throw new Error(`task already done: ${input.taskCode}`);
  const readiness = checkReadiness(db, task);
  const ready =
    readiness.blockedBy.length === 0 &&
    readiness.unreleasedDocuments.length === 0 &&
    readiness.changedScopes.length === 0;
  if (!ready) {
    return {
      ready: false,
      blockedBy: readiness.blockedBy,
      unreleasedDocuments: readiness.unreleasedDocuments,
      changedScopes: readiness.changedScopes,
      missingDocuments: readiness.missingDocuments,
      note: readiness.unreleasedDocuments.length
        ? "release the scoped documents first, then rebase the task"
        : readiness.changedScopes.length
          ? "scoped documents have newer releases; run task rebase after reviewing changes"
          : "blocking tasks must finish first",
    };
  }

  const baseline = baselineOf(task);
  const docs = [];
  for (const scope of scopeRows(db, task.id)) {
    if (scope.kind !== "document") continue;
    const doc = documentByCode(db, scope.target_code)!;
    const version = baseline[doc.id] ?? latestRelease(db, doc.id)!.version;
    const rel = releaseByVersion(db, doc.id, version)!;
    const outline = JSON.parse(rel.sections_json) as {
      anchor: string;
      title: string;
      level: number;
      size: number;
      hash: string;
    }[];
    const entry: Record<string, unknown> = {
      documentCode: doc.code,
      title: doc.title,
      type: doc.type,
      release: version,
      outline,
    };
    if (input.section) {
      const parsed = parseMarkdown(rel.content);
      const sec = parsed.sections.find((s) => s.anchor === input.section);
      if (sec) entry.sectionMarkdown = { anchor: sec.anchor, markdown: sec.full };
    }
    docs.push(entry);
  }

  if (task.status === "open") {
    db.prepare(`UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ?`).run(
      nowIso(),
      task.id,
    );
  }
  return {
    ready: true,
    taskCode: task.code,
    intent: task.intent,
    baselineRelease: baseline,
    documents: docs,
    screens: scopeRows(db, task.id).filter((s) => s.kind === "screen").map((s) => s.target_code),
    findings: listFindings(db, { taskId: task.id }),
    gate: { policy: task.gate_policy },
    workflow: [
      "1. read the scoped documents (spec_document per section you touch)",
      "2. propose_finding when the spec misses, contradicts, or is wrong — never patch the spec yourself",
      "3. submit_plan with files you will touch and checks you will run",
      "4. wait for approval (get_gate); low-risk plans with files may auto-approve when policy is assignee",
      "5. implement, then submit_evidence mapped to sections",
      "6. report_review with review links, or report_result for work without a merge request",
    ],
  };
}

const RISK_ORDER = ["low", "medium", "high"] as const;

function riskAtLeast(risk: string, floor: string): string {
  return RISK_ORDER.indexOf(risk as never) >= RISK_ORDER.indexOf(floor as never) ? risk : floor;
}

// assessedRisk: server tự chấm, không thấp hơn risk dev tự khai.
// Thiếu files → ít nhất medium (không biết độ phủ). specRefs không phủ hết scope → ít nhất medium.
export function assessRisk(
  payload: { risk: string; files?: string[]; specRefs?: string[] },
  scopeDocCodes: string[],
): string {
  let assessed = payload.risk;
  if (!payload.files || payload.files.length === 0) assessed = riskAtLeast(assessed, "medium");
  if (scopeDocCodes.length > 0) {
    const refs = (payload.specRefs ?? []).join(" ").toLowerCase();
    const uncovered = scopeDocCodes.filter((c) => !refs.includes(c.toLowerCase()));
    if (uncovered.length > 0) assessed = riskAtLeast(assessed, "medium");
  }
  return assessed;
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as object).sort()) {
      out[k] = sortKeysDeep((value as Record<string, unknown>)[k]);
    }
    return out;
  }
  return value;
}

function hashPlan(payload: object): string {
  return createHash("sha256").update(JSON.stringify(sortKeysDeep(payload)), "utf8").digest("hex").slice(0, 16);
}

export function submitPlan(
  db: DatabaseSync,
  input: {
    taskCode: string;
    summary: string;
    willDo: string[];
    wontDo: string[];
    specRefs: string[];
    risk: string;
    files?: string[];
    checks?: { name: string; command: string }[];
    questions?: string[];
    lenses?: string[];
  },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  if (task.status !== "in_progress") {
    throw new Error(`task must be in_progress to submit a plan (current: ${task.status}); run start_work first`);
  }
  const payload = {
    summary: input.summary,
    willDo: input.willDo,
    wontDo: input.wontDo,
    specRefs: input.specRefs,
    risk: input.risk,
    files: input.files ?? [],
    checks: input.checks ?? [],
    questions: input.questions ?? [],
    lenses: input.lenses ?? [],
  };
  const hash = hashPlan(payload);
  const existing = db
    .prepare(`SELECT * FROM plans WHERE task_id = ? AND hash = ? ORDER BY id DESC LIMIT 1`)
    .get(task.id, hash) as PlanRow | undefined;
  if (existing && (existing.status === "pending" || existing.status === "approved")) {
    return { duplicate: true, planId: existing.id, status: existing.status, note: "identical plan already submitted" };
  }
  const scopeDocCodes = scopeRows(db, task.id)
    .filter((s) => s.kind === "document")
    .map((s) => s.target_code);
  const assessed = assessRisk(
    { risk: input.risk, files: input.files, specRefs: input.specRefs },
    scopeDocCodes,
  );
  db.prepare(`UPDATE plans SET status = 'superseded' WHERE task_id = ? AND status IN ('pending', 'approved')`).run(task.id);
  const autoApproved =
    task.gate_policy === "assignee" && assessed === "low" && (input.files?.length ?? 0) > 0;
  const now = nowIso();
  const res = db
    .prepare(
      `INSERT INTO plans (task_id, payload_json, hash, risk, assessed_risk, status, decided_by, decision_note, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      task.id,
      JSON.stringify(payload),
      hash,
      input.risk,
      assessed,
      autoApproved ? "approved" : "pending",
      autoApproved ? "auto" : null,
      autoApproved ? "auto-approved: low assessed risk, policy assignee, files listed" : null,
      now,
      autoApproved ? now : null,
    );
  const planId = Number(res.lastInsertRowid);
  return {
    duplicate: false,
    planId,
    status: autoApproved ? "approved" : "pending",
    assessedRisk: assessed,
    autoApproved,
    note: autoApproved
      ? "plan auto-approved; implement and submit evidence"
      : task.gate_policy === "assignee"
        ? "show the plan to the user; call approve_plan only after they say yes"
        : "plan waits for reviewer approval on the CLI (task approve)",
  };
}

export function approvePlan(
  db: DatabaseSync,
  input: { taskCode: string; planId: number; note?: string; decidedBy: string },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  const plan = db.prepare(`SELECT * FROM plans WHERE id = ? AND task_id = ?`).get(input.planId, task.id) as
    | PlanRow
    | undefined;
  if (!plan) throw new Error(`plan ${input.planId} not found for task ${input.taskCode}`);
  if (plan.status === "approved") {
    return { alreadyDecided: true, planId: plan.id, status: "approved" };
  }
  if (plan.status !== "pending") {
    throw new Error(`plan ${plan.id} is ${plan.status}; submit a new plan`);
  }
  db.prepare(
    `UPDATE plans SET status = 'approved', decided_by = ?, decision_note = ?, decided_at = ? WHERE id = ?`,
  ).run(input.decidedBy, input.note ?? null, nowIso(), plan.id);
  return { alreadyDecided: false, planId: plan.id, status: "approved" };
}

export function rejectPlan(
  db: DatabaseSync,
  input: { taskCode: string; planId: number; note?: string },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  const plan = db.prepare(`SELECT * FROM plans WHERE id = ? AND task_id = ?`).get(input.planId, task.id) as
    | PlanRow
    | undefined;
  if (!plan) throw new Error(`plan ${input.planId} not found for task ${input.taskCode}`);
  if (plan.status !== "pending") throw new Error(`plan ${plan.id} is ${plan.status}`);
  db.prepare(`UPDATE plans SET status = 'rejected', decision_note = ?, decided_at = ? WHERE id = ?`).run(
    input.note ?? null,
    nowIso(),
    plan.id,
  );
  return { planId: plan.id, status: "rejected" };
}

export function getGate(db: DatabaseSync, taskCode: string) {
  const task = taskByCode(db, taskCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);
  const plan = latestPlan(db, task.id);
  const evidences = plan
    ? (db
        .prepare(`SELECT * FROM evidences WHERE task_id = ? AND plan_id = ? ORDER BY id`)
        .all(task.id, plan.id) as { id: number; payload_json: string; created_at: string }[])
    : [];
  return {
    taskCode: task.code,
    taskStatus: task.status,
    gatePolicy: task.gate_policy,
    plan: plan
      ? {
          id: plan.id,
          status: plan.status,
          risk: plan.risk,
          assessedRisk: plan.assessed_risk,
          payload: JSON.parse(plan.payload_json),
          decidedBy: plan.decided_by,
          decisionNote: plan.decision_note,
        }
      : null,
    evidenceCount: evidences.length,
    next: deriveNextStep(db, task),
  };
}

export function submitEvidence(
  db: DatabaseSync,
  input: {
    taskCode: string;
    planId: number;
    commitSha?: string;
    coverage: { section: string; status: string; proof?: string }[];
    checks?: { name: string; command: string; exitCode: number; excerpt?: string }[];
    outsideFiles?: string[];
  },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  const plan = db.prepare(`SELECT * FROM plans WHERE id = ? AND task_id = ?`).get(input.planId, task.id) as
    | PlanRow
    | undefined;
  if (!plan) throw new Error(`plan ${input.planId} not found for task ${input.taskCode}`);
  if (plan.status !== "approved") {
    throw new Error(`plan ${plan.id} is ${plan.status}; evidence requires an approved plan`);
  }
  if (input.outsideFiles && input.outsideFiles.length > 0) {
    return {
      accepted: false,
      reason: "outside_files",
      outsideFiles: input.outsideFiles,
      note: "changes touched files outside the approved plan; submit a new plan covering them and get it approved again",
    };
  }
  const payload = {
    coverage: input.coverage,
    checks: input.checks ?? [],
    commits: input.commitSha ? [input.commitSha] : [],
  };
  const res = db
    .prepare(
      `INSERT INTO evidences (task_id, plan_id, commit_sha, payload_json, created_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .run(task.id, input.planId, input.commitSha ?? null, JSON.stringify(payload), nowIso());
  const failedChecks = (input.checks ?? []).filter((c) => c.exitCode !== 0);
  return {
    accepted: true,
    evidenceId: Number(res.lastInsertRowid),
    warnings: failedChecks.length
      ? [`${failedChecks.length} check(s) have non-zero exit codes: ${failedChecks.map((c) => c.name).join(", ")}`]
      : [],
    note: "evidence stored; finish with report_review (merge request) or report_result (no merge request)",
  };
}

export function reportReview(
  db: DatabaseSync,
  input: { taskCode: string; reviewUrls: string[]; note?: string },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  if (task.status !== "in_progress") throw new Error(`task must be in_progress (current: ${task.status})`);
  if (task.review_url_prefix) {
    const bad = input.reviewUrls.filter((u) => !u.startsWith(task.review_url_prefix!));
    if (bad.length) {
      throw new Error(`review urls must start with ${task.review_url_prefix}: ${bad.join(", ")}`);
    }
  }
  const ev = db
    .prepare(`SELECT COUNT(*) AS n FROM evidences WHERE task_id = ?`)
    .get(task.id) as { n: number };
  if (ev.n === 0) throw new Error("no evidence submitted yet; submit_evidence first");
  db.prepare(`UPDATE tasks SET status = 'in_review', result_json = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify({ reviewUrls: input.reviewUrls, note: input.note ?? null }),
    nowIso(),
    task.id,
  );
  return { taskCode: task.code, status: "in_review", note: "the reviewer closes the task after merge" };
}

export function reportResult(
  db: DatabaseSync,
  input: { taskCode: string; summary: string; noMrReason?: string },
) {
  const task = taskByCode(db, input.taskCode);
  if (!task) throw new Error(`task not found: ${input.taskCode}`);
  if (task.status !== "in_progress") throw new Error(`task must be in_progress (current: ${task.status})`);
  db.prepare(`UPDATE tasks SET status = 'in_review', result_json = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify({ summary: input.summary, noMrReason: input.noMrReason ?? null }),
    nowIso(),
    task.id,
  );
  return { taskCode: task.code, status: "in_review" };
}

export function completeTask(db: DatabaseSync, taskCode: string): TaskRow {
  const task = taskByCode(db, taskCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);
  if (task.status !== "in_review") {
    throw new Error(`task must be in_review to close (current: ${task.status})`);
  }
  db.prepare(`UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?`).run(nowIso(), task.id);
  return taskByCode(db, taskCode)!;
}

export function reopenTask(db: DatabaseSync, taskCode: string, note?: string): TaskRow {
  const task = taskByCode(db, taskCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);
  if (task.status !== "in_review" && task.status !== "done") {
    throw new Error(`only in_review or done tasks can reopen (current: ${task.status})`);
  }
  db.prepare(`UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ?`).run(nowIso(), task.id);
  void note;
  return taskByCode(db, taskCode)!;
}

// rebase: nhấc baseline lên release mới nhất của mọi document trong scope.
// Dùng sau khi người dùng đã xem thay đổi (needsReview) hoặc sau khi release bổ sung.
export function rebaseTask(db: DatabaseSync, taskCode: string): { baseline: Record<string, number | null> } {
  const task = taskByCode(db, taskCode);
  if (!task) throw new Error(`task not found: ${taskCode}`);
  const baseline = baselineOf(task);
  for (const scope of scopeRows(db, task.id)) {
    if (scope.kind !== "document") continue;
    const doc = documentByCode(db, scope.target_code);
    if (!doc) continue;
    baseline[doc.id] = latestRelease(db, doc.id)?.version ?? null;
  }
  db.prepare(`UPDATE tasks SET baseline_json = ?, updated_at = ? WHERE id = ?`).run(
    JSON.stringify(baseline),
    nowIso(),
    task.id,
  );
  return { baseline };
}

export function listTasks(db: DatabaseSync, filter: { status?: string } = {}): object[] {
  const rows = (
    filter.status
      ? db.prepare(`SELECT * FROM tasks WHERE status = ? ORDER BY created_at`).all(filter.status)
      : db.prepare(`SELECT * FROM tasks ORDER BY created_at`).all()
  ) as unknown as TaskRow[];
  return rows.map((t) => taskSummary(db, t));
}
