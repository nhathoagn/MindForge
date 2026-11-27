// smoke.ts — kiểm chứng end-to-end: CLI thật (spawn) + MCP client thật qua stdio.
// Luồng: import doc → task bị chặn vì chưa release → release → rebase → start_work
// → plan → duyệt bằng CLI → evidence (kèm ca outsideFiles bị từ chối) → report_result
// → done. Chạy: node test/smoke.ts
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "mf-smoke-"));
const dbPath = join(tmp, "test.db");
const env = { ...process.env, MF_DB: dbPath };

let failures = 0;
let checks = 0;
function assert(cond: boolean, label: string, detail?: unknown): void {
  checks++;
  if (cond) {
    console.log(`ok ${checks} - ${label}`);
  } else {
    failures++;
    console.error(`FAIL ${checks} - ${label}`);
    if (detail !== undefined) console.error(JSON.stringify(detail, null, 2).slice(0, 1200));
  }
}

// CLI output được parse một lần ở boundary; hàm trả về unknown, caller chọn schema.
function cli(args: string[]): { code: number; stdout: string; json: unknown } {
  const res = spawnSync(process.execPath, [join(root, "src", "cli", "main.ts"), ...args], {
    env,
    encoding: "utf8",
    cwd: root,
  });
  if (res.status !== 0) {
    console.error(`cli ${args.join(" ")} exited ${res.status}: ${res.stderr}`);
  }
  let json: unknown = null;
  try {
    json = JSON.parse(res.stdout);
  } catch {
    json = null;
  }
  return { code: res.status ?? 1, stdout: res.stdout, json };
}

// --- schema ở boundary: output của tool MCP và của CLI ---
const zImportOut = z.object({ imported: z.boolean(), code: z.string() }).passthrough();
const zReleaseOut = z.object({ version: z.number() }).passthrough();
const zTaskDone = z.object({ status: z.string() }).passthrough();

const zTasksList = z.object({ tasks: z.array(z.object({ code: z.string() }).passthrough()) }).passthrough();
const zStartBlocked = z
  .object({
    ready: z.literal(false),
    unreleasedDocuments: z.array(z.string()).optional(),
    changedScopes: z.array(z.object({ documentCode: z.string() }).passthrough()).optional(),
  })
  .passthrough();
const zStartReady = z
  .object({
    ready: z.literal(true),
    documents: z.array(
      z.object({
        documentCode: z.string(),
        outline: z.array(z.object({ anchor: z.string() }).passthrough()),
      }).passthrough(),
    ),
  })
  .passthrough();
const zSpec = z.object({ markdown: z.string() }).passthrough();
const zSearch = z
  .object({ passages: z.array(z.object({ documentCode: z.string() }).passthrough()) })
  .passthrough();
const zFinding = z.object({ id: z.number() }).passthrough();
const zPlan = z
  .object({
    planId: z.number().optional(),
    status: z.string().optional(),
    autoApproved: z.boolean().optional(),
    assessedRisk: z.string().optional(),
    duplicate: z.boolean(),
  })
  .passthrough();
const zGate = z.object({ next: z.object({ action: z.string() }).passthrough() }).passthrough();
const zEvidence = z.object({ accepted: z.boolean(), reason: z.string().optional() }).passthrough();
const zReport = z.object({ status: z.string() }).passthrough();
const zConflicts = z
  .object({
    conflicts: z.array(
      z.object({
        kind: z.string(),
        occurrences: z.array(z.object({ documentCode: z.string() }).passthrough()).optional(),
      }).passthrough(),
    ),
  })
  .passthrough();
const zMap = z
  .object({
    released: z.literal(true),
    release: z.number(),
    edited: z.boolean().nullable(),
    outline: z.array(z.unknown()),
  })
  .passthrough();
const zGuide = z.object({ guide: z.string() }).passthrough();

async function main(): Promise<void> {
  // --- seed tài liệu ---
  mkdirSync(join(tmp, "docs"), { recursive: true });
  writeFileSync(
    join(tmp, "docs", "ORD-101.md"),
    `# ORD-101 Order entry

## Overview

Order entry creates a sales order. The order number has 8 digits.

## Validation

The delivery date must be at least 3 days after the order date.

## Output

The order is stored with status NEW. A confirmation PDF is optional.
`,
  );
  writeFileSync(
    join(tmp, "docs", "COMMON-DATES.md"),
    `# COMMON-DATES Date rules

## Format

Dates use ISO format YYYY-MM-DD. The fiscal year starts in April.

## Rounding

Amounts round to 2 decimal places, half up.
`,
  );

  // --- CLI: import + release common, tạo task khi ORD-101 chưa release ---
  const imp1 = cli(["doc", "import", join(tmp, "docs", "ORD-101.md")]);
  const imp1Out = zImportOut.safeParse(imp1.json);
  assert(imp1.code === 0 && imp1Out.success && imp1Out.data.code === "ORD-101", "import ORD-101");
  const imp2 = cli(["doc", "import", join(tmp, "docs", "COMMON-DATES.md"), "--type", "common"]);
  assert(imp2.code === 0, "import COMMON-DATES");
  cli(["doc", "release", "COMMON-DATES"]);

  const tnew = cli([
    "task", "new",
    "--intent", "Implement order validation",
    "--doc", "ORD-101",
    "--code", "T-001",
  ]);
  assert(tnew.code === 0, "create task T-001 scoped to unreleased ORD-101");

  // --- MCP client ---
  const client = new Client({ name: "smoke-test", version: "0.0.1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(root, "src", "mcp", "main.ts")],
    env: { MF_DB: dbPath, PATH: process.env.PATH ?? "" },
    cwd: root,
    stderr: "pipe",
  });
  await client.connect(transport);

  // gọi tool; trả về unknown, caller parse bằng schema zod phía trên
  async function call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    const res = await client.callTool({ name, arguments: args });
    const first = Array.isArray(res.content) ? res.content[0] : undefined;
    const text = first && first.type === "text" ? first.text : "";
    if (res.isError) {
      throw new Error(`tool ${name} error: ${text.slice(0, 300)}`);
    }
    return JSON.parse(text) as unknown;
  }

  // 1. start_work bị chặn vì ORD-101 chưa release
  const tasks = zTasksList.parse(await call("get_my_tasks"));
  assert(tasks.tasks.some((t) => t.code === "T-001"), "get_my_tasks lists T-001");
  const startBlocked = zStartBlocked.parse(await call("start_work", { taskCode: "T-001" }));
  assert(
    startBlocked.ready === false && (startBlocked.unreleasedDocuments ?? []).includes("ORD-101"),
    "start_work blocked: unreleased document",
    startBlocked,
  );

  // 2. release + rebase → start_work ready
  const rel1 = cli(["doc", "release", "ORD-101"]);
  const rel1Out = zReleaseOut.safeParse(rel1.json);
  assert(rel1.code === 0 && rel1Out.success && rel1Out.data.version === 1, "release ORD-101 v1");
  const rebase1 = cli(["task", "rebase", "T-001"]);
  assert(rebase1.code === 0, "rebase T-001 after release");
  const start = zStartReady.parse(await call("start_work", { taskCode: "T-001" }));
  assert(start.ready === true, "start_work ready after release + rebase", start);
  assert(
    start.documents[0]?.outline.length === 4,
    "work package has outline with 4 sections (preamble + 3 headings)",
    start.documents,
  );

  // 3. spec_document đọc một section
  const spec = zSpec.parse(await call("spec_document", { documentCode: "ORD-101", section: "validation" }));
  assert(spec.markdown.includes("at least 3 days"), "spec_document returns validation section text");

  // 4. search_documents tìm thấy passage
  const search = zSearch.parse(await call("search_documents", { queries: ["delivery date", "fiscal year"] }));
  assert(search.passages.some((p) => p.documentCode === "ORD-101"), "search finds ORD-101 passage");
  assert(search.passages.some((p) => p.documentCode === "COMMON-DATES"), "search finds COMMON-DATES passage");

  // 5. finding: propose → trả lời bằng CLI
  const finding = zFinding.parse(
    await call("propose_finding", {
      taskCode: "T-001",
      section: "validation",
      kind: "missing",
      description: "Spec does not say what happens when delivery date is before order date",
      options: ["Reject the order", "Default to order date"],
    }),
  );
  const fans = cli(["finding", "answer", String(finding.id), "--answer", "Reject the order with error E-102"]);
  assert(fans.code === 0, "answer finding via CLI");

  // 6. submit_plan — task policy reviewer → không auto-approve
  const planArgs = {
    taskCode: "T-001",
    summary: "Validate delivery date in order entry",
    willDo: ["add validation rule", "reject invalid orders with E-102"],
    wontDo: ["change the PDF output"],
    specRefs: ["ORD-101#validation"],
    risk: "low",
    files: ["src/orders/validate.ts"],
    checks: [{ name: "unit tests", command: "npm test" }],
  };
  const plan = zPlan.parse(await call("submit_plan", planArgs));
  assert(plan.status === "pending" && plan.autoApproved === false, "plan pending under reviewer policy", plan);
  assert(plan.assessedRisk === "low", "assessed risk stays low with files and spec refs");
  const planId = plan.planId;
  assert(typeof planId === "number", "planId present");
  if (typeof planId !== "number") throw new Error("no planId, cannot continue");

  // 6b. plan trùng → duplicate
  const dup = zPlan.parse(await call("submit_plan", planArgs));
  assert(dup.duplicate === true, "identical plan returns duplicate");

  // 6c. approve_plan qua MCP bị từ chối vì policy reviewer
  let mcpApproveRejected = false;
  try {
    await call("approve_plan", { taskCode: "T-001", planId });
  } catch {
    mcpApproveRejected = true;
  }
  assert(mcpApproveRejected, "approve_plan via MCP rejected under reviewer policy");

  // 6d. duyệt bằng CLI
  const appr = cli(["task", "approve", "T-001", String(planId)]);
  assert(appr.code === 0, "approve plan via CLI");

  // 7. get_gate → next là submit_evidence
  const gate = zGate.parse(await call("get_gate", { taskCode: "T-001" }));
  assert(gate.next.action === "submit_evidence", "gate next step is submit_evidence", gate.next);

  // 8. evidence với outsideFiles → bị từ chối
  const evBad = zEvidence.parse(
    await call("submit_evidence", {
      taskCode: "T-001",
      planId,
      coverage: [{ section: "validation", status: "DONE", proof: "rule implemented" }],
      outsideFiles: ["src/other.ts"],
    }),
  );
  assert(evBad.accepted === false && evBad.reason === "outside_files", "evidence rejected for outsideFiles");

  // 9. evidence hợp lệ
  const ev = zEvidence.parse(
    await call("submit_evidence", {
      taskCode: "T-001",
      planId,
      commitSha: "abc123",
      coverage: [{ section: "validation", status: "DONE", proof: "rejects with E-102" }],
      checks: [{ name: "unit tests", command: "npm test", exitCode: 0, excerpt: "12 passed" }],
    }),
  );
  assert(ev.accepted === true, "evidence accepted");

  // 10. report_result → in_review → CLI done
  const rep = zReport.parse(
    await call("report_result", {
      taskCode: "T-001",
      summary: "Validation implemented; orders with early delivery dates are rejected with E-102",
      noMrReason: "personal project, no merge request flow",
    }),
  );
  assert(rep.status === "in_review", "report_result moves task to in_review");
  const done = cli(["task", "done", "T-001"]);
  const doneOut = zTaskDone.safeParse(done.json);
  assert(done.code === 0 && doneOut.success && doneOut.data.status === "done", "close task via CLI");

  // 11. changedScopes: sửa doc, release v2, task mới start_work báo changed
  const t2 = cli(["task", "new", "--intent", "Adjust rounding", "--doc", "ORD-101", "--code", "T-002", "--gate", "assignee"]);
  assert(t2.code === 0, "create T-002 with assignee gate");
  const md = readFileSync(join(tmp, "docs", "ORD-101.md"), "utf8");
  writeFileSync(join(tmp, "docs", "ORD-101.md"), md.replace("at least 3 days", "at least 5 days"));
  const rel2 = cli(["doc", "release", "ORD-101"]);
  const rel2Out = zReleaseOut.safeParse(rel2.json);
  assert(rel2Out.success && rel2Out.data.version === 2, "release ORD-101 v2");
  const start2 = zStartBlocked.parse(await call("start_work", { taskCode: "T-002" }));
  assert(
    start2.ready === false && (start2.changedScopes?.length ?? 0) > 0,
    "start_work blocked: scope changed after baseline",
    start2,
  );
  cli(["task", "rebase", "T-002"]);
  const start2b = zStartReady.parse(await call("start_work", { taskCode: "T-002" }));
  assert(start2b.ready === true, "T-002 ready after rebase");

  // 12. auto-approve với policy assignee + risk low + có files
  const plan2 = zPlan.parse(
    await call("submit_plan", {
      taskCode: "T-002",
      summary: "Adjust validation window",
      willDo: ["change constant from 3 to 5 days"],
      wontDo: [],
      specRefs: ["ORD-101#validation"],
      risk: "low",
      files: ["src/orders/validate.ts"],
    }),
  );
  assert(plan2.autoApproved === true, "low-risk plan auto-approved under assignee policy", plan2);

  // 13. risk assessment: thiếu files → assessed không dưới medium
  const t3 = cli(["task", "new", "--intent", "No-files plan test", "--doc", "ORD-101", "--code", "T-003"]);
  assert(t3.code === 0, "create T-003");
  await call("start_work", { taskCode: "T-003" });
  const plan3 = zPlan.parse(
    await call("submit_plan", {
      taskCode: "T-003",
      summary: "vague plan",
      willDo: ["something"],
      wontDo: [],
      specRefs: [],
      risk: "low",
    }),
  );
  assert(
    plan3.assessedRisk === "medium" || plan3.assessedRisk === "high",
    "plan without files and spec refs assessed at least medium",
    plan3,
  );

  // 14. find_document_conflicts: hai doc cùng chữ khác số
  writeFileSync(
    join(tmp, "docs", "ORD-102.md"),
    `# ORD-102 Order copy

## Validation

The delivery date must be at least 7 days after the order date.
`,
  );
  cli(["doc", "import", join(tmp, "docs", "ORD-102.md")]);
  cli(["doc", "release", "ORD-102"]);
  const conflicts = zConflicts.parse(await call("find_document_conflicts", {}));
  assert(
    conflicts.conflicts.some(
      (c) =>
        c.kind === "value" &&
        c.occurrences?.some((o) => o.documentCode === "ORD-101") &&
        c.occurrences?.some((o) => o.documentCode === "ORD-102"),
    ),
    "find_document_conflicts spots the 5-vs-7-day contradiction",
    conflicts.conflicts,
  );

  // 15. map_document: outline + edited flag false sau release mới nhất
  const map = zMap.parse(await call("map_document", { documentCode: "ORD-101" }));
  assert(map.released === true && map.release === 2, "map_document shows release v2");
  assert(Array.isArray(map.outline) && map.edited === false, "outline present, edited false");

  // 16. get_guide
  const guide = zGuide.parse(await call("get_guide", { topic: "evidence" }));
  assert(guide.guide.length > 100, "get_guide returns evidence guide");

  // 17. REST API trên cùng core: spawn server thật, đi một vòng task qua HTTP
  const apiPort = 18000 + Math.floor(Math.random() * 2000);
  const apiProc = spawn(process.execPath, [join(root, "src", "api", "main.ts")], {
    env: { ...env, MF_PORT: String(apiPort) },
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    let apiUp = false;
    for (let i = 0; i < 50; i++) {
      try {
        const r = await fetch(`http://localhost:${apiPort}/api/health`);
        if (r.ok) {
          apiUp = true;
          break;
        }
      } catch {
        await sleep(100);
      }
    }
    assert(apiUp, "REST API health endpoint responds");

    const zCreated = z.object({ code: z.string(), status: z.string().optional() }).passthrough();

    const docsRes = await fetch(`http://localhost:${apiPort}/api/documents`);
    const docsList = z.array(z.object({ code: z.string() }).passthrough()).parse(await docsRes.json());
    assert(
      docsList.some((d) => d.code === "ORD-101") && docsList.some((d) => d.code === "COMMON-DATES"),
      "API lists imported documents",
    );

    const searchRes = await fetch(`http://localhost:${apiPort}/api/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ queries: ["fiscal year"] }),
    });
    const apiSearch = zSearch.parse(await searchRes.json());
    assert(
      apiSearch.passages.some((p) => p.documentCode === "COMMON-DATES"),
      "API full-text search works over shared core",
    );

    // một vòng task hoàn chỉnh qua HTTP: new → start → plan → approve → evidence → result → done
    const newTask = zCreated.parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ intent: "API roundtrip", scopeDocuments: ["ORD-101"], code: "T-API" }),
        })
      ).json(),
    );
    assert(newTask.code === "T-API", "API creates task");
    const startApi = z.object({ ready: z.literal(true) }).passthrough().parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks/T-API/start`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).json(),
    );
    // ORD-101 có release mới hơn baseline của task mới tạo? không — task tạo sau release v2 nên baseline = 2
    assert(startApi.ready === true, "API start_work ready for fresh task", startApi);

    const planApi = zPlan.parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks/T-API/plans`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            summary: "api test plan",
            willDo: ["nothing real"],
            wontDo: [],
            specRefs: ["ORD-101#validation"],
            risk: "low",
            files: ["src/api-test.ts"],
          }),
        })
      ).json(),
    );
    const apiPlanId = planApi.planId;
    assert(typeof apiPlanId === "number" && planApi.status === "pending", "API plan pending (reviewer policy)");
    if (typeof apiPlanId !== "number") throw new Error("no api planId");

    const approveRes = await fetch(`http://localhost:${apiPort}/api/tasks/T-API/plans/${apiPlanId}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ note: "looks fine" }),
    });
    assert(approveRes.ok, "API approves plan");

    const evApi = zEvidence.parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks/T-API/evidence`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            planId: apiPlanId,
            coverage: [{ section: "validation", status: "DONE", proof: "test evidence" }],
          }),
        })
      ).json(),
    );
    assert(evApi.accepted === true, "API accepts evidence");

    const resultRes = zReport.parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks/T-API/result`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ summary: "api roundtrip complete" }),
        })
      ).json(),
    );
    assert(resultRes.status === "in_review", "API report_result moves to in_review");

    const doneRes = zCreated.parse(
      await (
        await fetch(`http://localhost:${apiPort}/api/tasks/T-API/done`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).json(),
    );
    assert(doneRes.status === "done", "API closes task");

    // shape sai → 400 có message, không phải 500
    const badRes = await fetch(`http://localhost:${apiPort}/api/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ nope: true }),
    });
    assert(badRes.status === 400, "API rejects invalid body with 400");

    // không tìm thấy → 404
    const missRes = await fetch(`http://localhost:${apiPort}/api/documents/NOPE/spec`);
    assert(missRes.status === 404, "API returns 404 for unknown document");

  } finally {
    apiProc.kill();
  }

  await client.close();
  rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${checks} checks, ${failures} failures`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
