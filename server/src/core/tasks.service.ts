// tasks.service.ts — máy trạng thái task có gate:
// open → in_progress (start_work) → plan pending → approved → evidence → in_review → done.
// Luật chặn: blockedBy chưa xong, scope chưa release, scope có release mới, outsideFiles ≠ ∅.
import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { DbService, nowIso } from "./db.ts";
import { DocumentsService } from "./documents.service.ts";
import { parseMarkdown } from "./markdown.ts";
import { FindingsService } from "./findings.service.ts";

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
  baseline_json: Record<string, number | null>;
  next_step: string | null;
  result_json: unknown;
  created_at: Date;
  updated_at: Date;
}

interface PlanRow {
  id: number;
  task_id: string;
  payload_json: Record<string, unknown>;
  hash: string;
  risk: string;
  assessed_risk: string;
  status: string;
  decided_by: string | null;
  decision_note: string | null;
  created_at: Date;
  decided_at: Date | null;
}

const RISK_ORDER = ["low", "medium", "high"] as const;

function riskAtLeast(risk: string, floor: string): string {
  return RISK_ORDER.indexOf(risk as never) >= RISK_ORDER.indexOf(floor as never) ? risk : floor;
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

@Injectable()
export class TasksService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(FindingsService) private readonly findings: FindingsService,
  ) {}

  async byCode(code: string): Promise<TaskRow | null> {
    return this.db.one<TaskRow>(`SELECT * FROM tasks WHERE code = $1`, [code]);
  }

  private async scopeRows(taskId: string): Promise<{ kind: string; target_code: string }[]> {
    return this.db.all(
      `SELECT kind, target_code FROM task_scopes WHERE task_id = $1 ORDER BY kind, target_code`,
      [taskId],
    );
  }

  private async blockerRows(
    taskId: string,
  ): Promise<{ blocker_id: string; code: string; status: string }[]> {
    return this.db.all(
      `SELECT b.blocker_id, t.code, t.status FROM task_blockers b JOIN tasks t ON t.id = b.blocker_id WHERE b.task_id = $1`,
      [taskId],
    );
  }

  private async latestPlan(taskId: string): Promise<PlanRow | null> {
    return this.db.one<PlanRow>(
      `SELECT * FROM plans WHERE task_id = $1 ORDER BY id DESC LIMIT 1`,
      [taskId],
    );
  }

  // nextStep.actor: dev (agent qua MCP), reviewer (người duyệt), ba, system.
  async deriveNextStep(task: TaskRow): Promise<{ actor: string; action: string; detail: string }> {
    if (task.status === "open") {
      return { actor: "dev", action: "start_work", detail: "load the work package and confirm readiness" };
    }
    if (task.status === "done") {
      return { actor: "system", action: "none", detail: "task is done" };
    }
    if (task.status === "in_review") {
      return { actor: "reviewer", action: "task done", detail: "review the result, then close or reopen" };
    }
    const open = await this.findings.list({ taskId: task.id, status: "open" });
    if (open.length) {
      return {
        actor: "ba",
        action: "finding answer",
        detail: `${open.length} open finding(s) wait for a decision`,
      };
    }
    const latest = await this.latestPlan(task.id);
    if (!latest || latest.status === "rejected" || latest.status === "superseded") {
      return { actor: "dev", action: "submit_plan", detail: "no approved plan yet" };
    }
    if (latest.status === "pending") {
      return { actor: "reviewer", action: "approve plan", detail: `plan #${latest.id} waits for approval` };
    }
    const ev = await this.db.one<{ n: string }>(
      `SELECT COUNT(*) AS n FROM evidences WHERE task_id = $1 AND plan_id = $2`,
      [task.id, latest.id],
    );
    if (Number(ev?.n ?? 0) === 0) {
      return { actor: "dev", action: "submit_evidence", detail: `plan #${latest.id} approved; implement and submit evidence` };
    }
    return { actor: "dev", action: "report_review or report_result", detail: "evidence submitted; report the outcome" };
  }

  async create(input: {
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
  }): Promise<TaskRow> {
    const now = nowIso();
    const id = randomUUID();
    const seq = await this.db.one<{ n: string }>(`SELECT COUNT(*) AS n FROM tasks`);
    const code = input.code ?? `T-${String(Number(seq?.n ?? 0) + 1).padStart(3, "0")}`;
    if (await this.byCode(code)) throw new Error(`task code already exists: ${code}`);

    // baseline: release mới nhất của từng document trong scope tại lúc tạo task
    const baseline: Record<string, number | null> = {};
    for (const docCode of input.scopeDocuments ?? []) {
      const doc = await this.documents.byCode(docCode);
      if (!doc) throw new Error(`scope document not found: ${docCode}`);
      baseline[doc.id] = (await this.documents.latestRelease(doc.id))?.version ?? null;
    }

    await this.db.query(
      `INSERT INTO tasks (id, code, intent, assignee, status, due, issue, gate_policy, review_url_prefix, baseline_json, next_step, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'open', $5, $6, $7, $8, $9, NULL, $10, $10)`,
      [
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
      ],
    );
    for (const docCode of input.scopeDocuments ?? []) {
      await this.db.query(`INSERT INTO task_scopes (task_id, kind, target_code) VALUES ($1, 'document', $2)`, [
        id,
        docCode,
      ]);
    }
    for (const scr of input.scopeScreens ?? []) {
      await this.db.query(`INSERT INTO task_scopes (task_id, kind, target_code) VALUES ($1, 'screen', $2)`, [
        id,
        scr,
      ]);
    }
    for (const blockerCode of input.blockedBy ?? []) {
      const blocker = await this.byCode(blockerCode);
      if (!blocker) throw new Error(`blocker task not found: ${blockerCode}`);
      await this.db.query(`INSERT INTO task_blockers (task_id, blocker_id) VALUES ($1, $2)`, [id, blocker.id]);
    }
    return (await this.byCode(code))!;
  }

  async addBlocker(taskCode: string, blockerCode: string): Promise<void> {
    const task = await this.byCode(taskCode);
    const blocker = await this.byCode(blockerCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    if (!blocker) throw new Error(`blocker task not found: ${blockerCode}`);
    await this.db.query(
      `INSERT INTO task_blockers (task_id, blocker_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [task.id, blocker.id],
    );
  }

  async checkReadiness(task: TaskRow): Promise<{
    blockedBy: { code: string; status: string }[];
    unreleasedDocuments: string[];
    changedScopes: { documentCode: string; baseline: number | null; latest: number }[];
    missingDocuments: string[];
  }> {
    const baseline = task.baseline_json ?? {};
    const out = {
      blockedBy: (await this.blockerRows(task.id)).filter((b) => b.status !== "done"),
      unreleasedDocuments: [] as string[],
      changedScopes: [] as { documentCode: string; baseline: number | null; latest: number }[],
      missingDocuments: [] as string[],
    };
    for (const scope of await this.scopeRows(task.id)) {
      if (scope.kind !== "document") continue;
      const doc = await this.documents.byCode(scope.target_code);
      if (!doc) {
        out.missingDocuments.push(scope.target_code);
        continue;
      }
      const latest = await this.documents.latestRelease(doc.id);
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

  private async taskSummary(task: TaskRow) {
    const readiness = await this.checkReadiness(task);
    const openFindings = (await this.findings.list({ taskId: task.id, status: "open" })).length;
    return {
      code: task.code,
      intent: task.intent,
      status: task.status,
      assignee: task.assignee,
      due: task.due,
      issue: task.issue,
      scopes: await this.scopeRows(task.id),
      nextStep: await this.deriveNextStep(task),
      blockedBy: readiness.blockedBy,
      unreleasedDocuments: readiness.unreleasedDocuments,
      changedScopes: readiness.changedScopes,
      waitingForDocument: readiness.unreleasedDocuments.length > 0,
      needsReview: readiness.changedScopes.length > 0,
      openFindings,
    };
  }

  async myTasks(): Promise<{ tasks: object[] }> {
    const rows = await this.db.all<TaskRow>(
      `SELECT * FROM tasks WHERE status != 'done' ORDER BY created_at`,
    );
    const summaries = [];
    for (const t of rows) summaries.push(await this.taskSummary(t));
    // task không bị chặn lên trước
    summaries.sort((a, b) => a.blockedBy.length - b.blockedBy.length);
    return { tasks: summaries };
  }

  async get(code: string) {
    const task = await this.byCode(code);
    if (!task) throw new Error(`task not found: ${code}`);
    return {
      ...(await this.taskSummary(task)),
      gatePolicy: task.gate_policy,
      baseline: task.baseline_json ?? {},
      findings: await this.findings.list({ taskId: task.id }),
    };
  }

  async list(filter: { status?: string } = {}): Promise<object[]> {
    const rows = filter.status
      ? await this.db.all<TaskRow>(`SELECT * FROM tasks WHERE status = $1 ORDER BY created_at`, [filter.status])
      : await this.db.all<TaskRow>(`SELECT * FROM tasks ORDER BY created_at`);
    const out = [];
    for (const t of rows) out.push(await this.taskSummary(t));
    return out;
  }

  async startWork(input: { taskCode: string; section?: string }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    if (task.status === "done") throw new Error(`task already done: ${input.taskCode}`);
    const readiness = await this.checkReadiness(task);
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

    const baseline = task.baseline_json ?? {};
    const docs = [];
    for (const scope of await this.scopeRows(task.id)) {
      if (scope.kind !== "document") continue;
      const doc = (await this.documents.byCode(scope.target_code))!;
      const version = baseline[doc.id] ?? (await this.documents.latestRelease(doc.id))!.version;
      const rel = (await this.documents.releaseByVersion(doc.id, version))!;
      const entry: Record<string, unknown> = {
        documentCode: doc.code,
        title: doc.title,
        type: doc.type,
        release: version,
        outline: rel.sections_json,
      };
      if (input.section) {
        const parsed = parseMarkdown(rel.content);
        const sec = parsed.sections.find((s) => s.anchor === input.section);
        if (sec) entry.sectionMarkdown = { anchor: sec.anchor, markdown: sec.full };
      }
      docs.push(entry);
    }

    if (task.status === "open") {
      await this.db.query(`UPDATE tasks SET status = 'in_progress', updated_at = $1 WHERE id = $2`, [
        nowIso(),
        task.id,
      ]);
    }
    return {
      ready: true,
      taskCode: task.code,
      intent: task.intent,
      baselineRelease: baseline,
      documents: docs,
      screens: (await this.scopeRows(task.id)).filter((s) => s.kind === "screen").map((s) => s.target_code),
      findings: await this.findings.list({ taskId: task.id }),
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

  assessRisk(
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

  async submitPlan(input: {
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
  }) {
    const task = await this.byCode(input.taskCode);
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
    const hash = createHash("sha256")
      .update(JSON.stringify(sortKeysDeep(payload)), "utf8")
      .digest("hex")
      .slice(0, 16);
    const existing = await this.db.one<PlanRow>(
      `SELECT * FROM plans WHERE task_id = $1 AND hash = $2 ORDER BY id DESC LIMIT 1`,
      [task.id, hash],
    );
    if (existing && (existing.status === "pending" || existing.status === "approved")) {
      return { duplicate: true, planId: existing.id, status: existing.status, note: "identical plan already submitted" };
    }
    const scopeDocCodes = (await this.scopeRows(task.id))
      .filter((s) => s.kind === "document")
      .map((s) => s.target_code);
    const assessed = this.assessRisk(
      { risk: input.risk, files: input.files, specRefs: input.specRefs },
      scopeDocCodes,
    );
    await this.db.query(
      `UPDATE plans SET status = 'superseded' WHERE task_id = $1 AND status IN ('pending', 'approved')`,
      [task.id],
    );
    const autoApproved =
      task.gate_policy === "assignee" && assessed === "low" && (input.files?.length ?? 0) > 0;
    const now = nowIso();
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO plans (task_id, payload_json, hash, risk, assessed_risk, status, decided_by, decision_note, created_at, decided_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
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
      ],
    );
    const planId = row!.id;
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
          : "plan waits for reviewer approval (web UI or CLI: task approve)",
    };
  }

  async approvePlan(input: { taskCode: string; planId: number; note?: string; decidedBy: string }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    const plan = await this.db.one<PlanRow>(`SELECT * FROM plans WHERE id = $1 AND task_id = $2`, [
      input.planId,
      task.id,
    ]);
    if (!plan) throw new Error(`plan ${input.planId} not found for task ${input.taskCode}`);
    if (plan.status === "approved") {
      return { alreadyDecided: true, planId: plan.id, status: "approved" };
    }
    if (plan.status !== "pending") {
      throw new Error(`plan ${plan.id} is ${plan.status}; submit a new plan`);
    }
    await this.db.query(
      `UPDATE plans SET status = 'approved', decided_by = $1, decision_note = $2, decided_at = $3 WHERE id = $4`,
      [input.decidedBy, input.note ?? null, nowIso(), plan.id],
    );
    return { alreadyDecided: false, planId: plan.id, status: "approved" };
  }

  async rejectPlan(input: { taskCode: string; planId: number; note?: string }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    const plan = await this.db.one<PlanRow>(`SELECT * FROM plans WHERE id = $1 AND task_id = $2`, [
      input.planId,
      task.id,
    ]);
    if (!plan) throw new Error(`plan ${input.planId} not found for task ${input.taskCode}`);
    if (plan.status !== "pending") throw new Error(`plan ${plan.id} is ${plan.status}`);
    await this.db.query(`UPDATE plans SET status = 'rejected', decision_note = $1, decided_at = $2 WHERE id = $3`, [
      input.note ?? null,
      nowIso(),
      plan.id,
    ]);
    return { planId: plan.id, status: "rejected" };
  }

  async gate(taskCode: string) {
    const task = await this.byCode(taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    const plan = await this.latestPlan(task.id);
    const evidences = plan
      ? await this.db.all<{ id: number }>(
          `SELECT id FROM evidences WHERE task_id = $1 AND plan_id = $2 ORDER BY id`,
          [task.id, plan.id],
        )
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
            payload: plan.payload_json,
            decidedBy: plan.decided_by,
            decisionNote: plan.decision_note,
          }
        : null,
      evidenceCount: evidences.length,
      next: await this.deriveNextStep(task),
    };
  }

  async submitEvidence(input: {
    taskCode: string;
    planId: number;
    commitSha?: string;
    coverage: { section: string; status: string; proof?: string }[];
    checks?: { name: string; command: string; exitCode: number; excerpt?: string }[];
    outsideFiles?: string[];
  }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    const plan = await this.db.one<PlanRow>(`SELECT * FROM plans WHERE id = $1 AND task_id = $2`, [
      input.planId,
      task.id,
    ]);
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
    const row = await this.db.one<{ id: number }>(
      `INSERT INTO evidences (task_id, plan_id, commit_sha, payload_json, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [task.id, input.planId, input.commitSha ?? null, JSON.stringify(payload), nowIso()],
    );
    const failedChecks = (input.checks ?? []).filter((c) => c.exitCode !== 0);
    return {
      accepted: true,
      evidenceId: row!.id,
      warnings: failedChecks.length
        ? [`${failedChecks.length} check(s) have non-zero exit codes: ${failedChecks.map((c) => c.name).join(", ")}`]
        : [],
      note: "evidence stored; finish with report_review (merge request) or report_result (no merge request)",
    };
  }

  async reportReview(input: { taskCode: string; reviewUrls: string[]; note?: string }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    if (task.status !== "in_progress") throw new Error(`task must be in_progress (current: ${task.status})`);
    if (task.review_url_prefix) {
      const bad = input.reviewUrls.filter((u) => !u.startsWith(task.review_url_prefix!));
      if (bad.length) {
        throw new Error(`review urls must start with ${task.review_url_prefix}: ${bad.join(", ")}`);
      }
    }
    const ev = await this.db.one<{ n: string }>(`SELECT COUNT(*) AS n FROM evidences WHERE task_id = $1`, [
      task.id,
    ]);
    if (Number(ev?.n ?? 0) === 0) throw new Error("no evidence submitted yet; submit_evidence first");
    await this.db.query(`UPDATE tasks SET status = 'in_review', result_json = $1, updated_at = $2 WHERE id = $3`, [
      JSON.stringify({ reviewUrls: input.reviewUrls, note: input.note ?? null }),
      nowIso(),
      task.id,
    ]);
    return { taskCode: task.code, status: "in_review", note: "the reviewer closes the task after merge" };
  }

  async reportResult(input: { taskCode: string; summary: string; noMrReason?: string }) {
    const task = await this.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    if (task.status !== "in_progress") throw new Error(`task must be in_progress (current: ${task.status})`);
    await this.db.query(`UPDATE tasks SET status = 'in_review', result_json = $1, updated_at = $2 WHERE id = $3`, [
      JSON.stringify({ summary: input.summary, noMrReason: input.noMrReason ?? null }),
      nowIso(),
      task.id,
    ]);
    return { taskCode: task.code, status: "in_review" };
  }

  async complete(taskCode: string): Promise<TaskRow> {
    const task = await this.byCode(taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    if (task.status !== "in_review") {
      throw new Error(`task must be in_review to close (current: ${task.status})`);
    }
    await this.db.query(`UPDATE tasks SET status = 'done', updated_at = $1 WHERE id = $2`, [nowIso(), task.id]);
    return (await this.byCode(taskCode))!;
  }

  async reopen(taskCode: string): Promise<TaskRow> {
    const task = await this.byCode(taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    if (task.status !== "in_review" && task.status !== "done") {
      throw new Error(`only in_review or done tasks can reopen (current: ${task.status})`);
    }
    await this.db.query(`UPDATE tasks SET status = 'in_progress', updated_at = $1 WHERE id = $2`, [
      nowIso(),
      task.id,
    ]);
    return (await this.byCode(taskCode))!;
  }

  // rebase: nhấc baseline lên release mới nhất của mọi document trong scope.
  async rebase(taskCode: string): Promise<{ baseline: Record<string, number | null> }> {
    const task = await this.byCode(taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    const baseline = { ...(task.baseline_json ?? {}) };
    for (const scope of await this.scopeRows(task.id)) {
      if (scope.kind !== "document") continue;
      const doc = await this.documents.byCode(scope.target_code);
      if (!doc) continue;
      baseline[doc.id] = (await this.documents.latestRelease(doc.id))?.version ?? null;
    }
    await this.db.query(`UPDATE tasks SET baseline_json = $1, updated_at = $2 WHERE id = $3`, [
      JSON.stringify(baseline),
      nowIso(),
      task.id,
    ]);
    return { baseline };
  }
}
