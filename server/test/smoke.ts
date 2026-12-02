// smoke.ts — kiểm chứng end-to-end: CLI thật (spawn qua tsx) + MCP client thật qua stdio
// + REST API thật. Luồng: import doc → task bị chặn vì chưa release → release → rebase
// → start_work → plan → duyệt bằng CLI → evidence → report_result → done; thêm khối B
// (screens + transitions + system map + impact).
// Database: mf_smoke_<pid> tạo mới mỗi lần chạy trên Postgres local — không drop, không
// đụng database khác. Chạy: npx tsx test/smoke.ts
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import pg from "pg";
import { z } from "zod";

const root = join(import.meta.dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "mf-smoke-"));
const dbName = `mf_smoke_${process.pid}`;
const adminUrl =
  process.env.MF_ADMIN_URL ?? "postgres://postgres:postgres@localhost:15432/postgres";
const dbUrl = adminUrl.replace(/\/[^/]*$/, `/${dbName}`);

// spawn tsx qua shim của npm — Windows cần .cmd khi shell:true không dùng được trong spawnSync
const isWin = process.platform === "win32";
const tsxBin = join(root, "node_modules", ".bin", isWin ? "tsx.cmd" : "tsx");

const env = { ...process.env, MF_DATABASE_URL: dbUrl };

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
  const res = spawnSync(tsxBin, [join(root, "src", "cli", "main.ts"), ...args], {
    env,
    encoding: "utf8",
    cwd: root,
    shell: isWin,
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
    released: z.boolean().optional(),
    release: z.number().optional(),
    outline: z.array(z.object({ anchor: z.string() }).passthrough()).optional(),
    edited: z.boolean().optional(),
  })
  .passthrough();
const zGuide = z.object({ guide: z.string() }).passthrough();
const zSystemMap = z
  .object({
    modules: z.array(
      z.object({
        name: z.string(),
        screens: z.array(z.object({ code: z.string() }).passthrough()),
      }).passthrough(),
    ),
    edges: z.array(z.object({ from: z.string(), to: z.string() }).passthrough()),
  })
  .passthrough();
const zImpact = z
  .object({
    impacted: z.array(z.object({ code: z.string(), depth: z.number() }).passthrough()),
  })
  .passthrough();

async function main(): Promise<void> {
  // --- tạo database test mới (CREATE là additive; không drop gì cả) ---
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(dbName)}`);
  await admin.end();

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
    command: tsxBin,
    args: [join(root, "src", "mcp", "main.ts")],
    env: { MF_DATABASE_URL: dbUrl, PATH: process.env.PATH ?? "" },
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

  // 4. search_documents tìm thấy passage (pg_trgm ILIKE)
  const search = zSearch.parse(await call("search_documents", { queries: ["delivery date", "fiscal year"] }));
  assert(search.passages.some((p) => p.documentCode === "ORD-101"), "search finds ORD-101 passage");
  assert(search.passages.some((p) => p.documentCode === "COMMON-DATES"), "search finds COMMON-DATES passage");

  // 4b. search tiếng Nhật substring (trigram cũng xử lý CJK)
  writeFileSync(
    join(tmp, "docs", "ORD-JP.md"),
    `# ORD-JP 受注入力

## 概要

受注番号は8桁です。納期は注文日の3日後以降でなければなりません。
`,
  );
  cli(["doc", "import", join(tmp, "docs", "ORD-JP.md")]);
  cli(["doc", "release", "ORD-JP"]);
  const searchJp = zSearch.parse(await call("search_documents", { queries: ["納期"] }));
  assert(searchJp.passages.some((p) => p.documentCode === "ORD-JP"), "search finds Japanese substring passage");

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

  // --- khối B: screens + transitions ---

  // 17. CLI seed screens từ CSV
  writeFileSync(
    join(tmp, "docs", "screens.csv"),
    `code,name,type,module,is_entry
CA3020,Order entry detail,detail,sales,true
CA3010,Order list,list,sales,false
DA1040,Shipment report,report,shipping,false
`,
  );
  const scrImp = cli(["screen", "import", join(tmp, "docs", "screens.csv")]);
  const scrImpOut = z.object({ imported: z.number() }).passthrough().safeParse(scrImp.json);
  assert(scrImp.code === 0 && scrImpOut.success && scrImpOut.data.imported === 3, "CSV import creates 3 screens", scrImp.json);

  // 18. transitions + link document
  cli(["screen", "transition", "CA3010", "CA3020", "--trigger", "open detail"]);
  cli(["screen", "transition", "CA3020", "DA1040", "--trigger", "confirm", "--role", "main"]);
  cli(["screen", "link", "CA3020", "--doc", "ORD-101"]);

  const systemMap = zSystemMap.parse(await call("map_system"));
  const salesModule = systemMap.modules.find((m) => m.name === "sales");
  assert(
    salesModule !== undefined && salesModule.screens.some((s) => s.code === "CA3020"),
    "map_system groups CA3020 under sales module",
    systemMap,
  );
  assert(
    systemMap.edges.some((e) => e.from === "CA3020" && e.to === "DA1040"),
    "map_system includes the transition edge",
  );

  // 19. spec_screen có document link với release
  const scrSpec = z
    .object({
      documents: z.array(z.object({ document_code: z.string(), release: z.number().nullable() }).passthrough()),
    })
    .passthrough()
    .parse(await call("spec_screen", { screenCode: "CA3020" }));
  assert(
    scrSpec.documents.some((d) => d.document_code === "ORD-101" && d.release === 2),
    "spec_screen links ORD-101 at release v2",
    scrSpec,
  );

  // 20. map_impact từ CA3010 lan tới CA3020 và DA1040
  const impact = zImpact.parse(await call("map_impact", { screenCode: "CA3010" }));
  assert(
    impact.impacted.some((i) => i.code === "CA3020" && i.depth === 1) &&
      impact.impacted.some((i) => i.code === "DA1040" && i.depth === 2),
    "map_impact BFS reaches CA3020 depth 1 and DA1040 depth 2",
    impact,
  );

  // 21. list_screens filter theo module
  const scrList = z
    .array(z.object({ code: z.string() }).passthrough())
    .parse(await call("list_screens", { group: "sales" }));
  assert(
    scrList.length === 2 && scrList.every((s) => s.code.startsWith("CA")),
    "list_screens filters by module",
  );

  // --- REST API trên cùng core: spawn server thật, đi một vòng task qua HTTP ---
  const apiPort = 18000 + Math.floor(Math.random() * 2000);
  const apiProc = spawn(tsxBin, [join(root, "src", "api", "main.ts")], {
    env: { ...env, MF_PORT: String(apiPort) },
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    shell: isWin,
  });
  try {
    let apiUp = false;
    for (let i = 0; i < 100; i++) {
      try {
        const r = await fetch(`http://localhost:${apiPort}/api/health`);
        if (r.ok) {
          apiUp = true;
          break;
        }
      } catch {
        // chưa lên — chờ thêm
      }
      await sleep(150);
    }
    assert(apiUp, "REST API health endpoint responds");

    const baseUrl = `http://localhost:${apiPort}`;
    const zCreated = z.object({ code: z.string(), status: z.string().optional() }).passthrough();
    const zAuthRes = z
      .object({
        token: z.string(),
        expiresAt: z.string(),
        user: z.object({ id: z.string(), email: z.string(), role: z.string() }).passthrough(),
      })
      .passthrough();

    async function apiJson(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (opts.token) headers["authorization"] = `Bearer ${opts.token}`;
      const r = await fetch(`${baseUrl}${path}`, {
        method: opts.method ?? "GET",
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const data: unknown = await r.json().catch(() => null);
      return { status: r.status, ok: r.ok, data };
    }

    // unauthenticated request rejected
    const unauthRes = await apiJson("/api/documents");
    assert(unauthRes.status === 401, "API rejects unauthenticated /api/documents with 401");

    // open registration: first user becomes admin, second becomes viewer
    const regAdmin = await apiJson("/api/auth/register", {
      method: "POST",
      body: { email: "admin@example.com", name: "Admin", password: "password123" },
    });
    const adminAuth = zAuthRes.parse(regAdmin.data);
    assert(regAdmin.status === 201 && adminAuth.user.role === "admin", "first registered user becomes admin");
    const adminToken = adminAuth.token;

    const regViewer = await apiJson("/api/auth/register", {
      method: "POST",
      body: { email: "viewer@example.com", name: "Viewer", password: "password123" },
    });
    const viewerAuth = zAuthRes.parse(regViewer.data);
    assert(regViewer.status === 201 && viewerAuth.user.role === "viewer", "second registered user defaults to viewer");
    const viewerToken = viewerAuth.token;

    // viewer can read, cannot write or manage users
    const viewerDocs = await apiJson("/api/documents", { token: viewerToken });
    assert(viewerDocs.status === 200, "viewer can read /api/documents");
    const viewerCreateTask = await apiJson("/api/tasks", {
      method: "POST",
      token: viewerToken,
      body: { intent: "Should fail", scopeDocuments: ["ORD-101"] },
    });
    assert(viewerCreateTask.status === 403, "viewer blocked from creating task with 403");
    const viewerUsers = await apiJson("/api/users", { token: viewerToken });
    assert(viewerUsers.status === 403, "viewer blocked from /api/users with 403");

    // admin creates ba, reviewer, dev accounts and logs them in
    const createRoleUser = async (email: string, name: string, role: string) => {
      const c = await apiJson("/api/users", {
        method: "POST",
        token: adminToken,
        body: { email, name, password: "password123", role },
      });
      assert(c.status === 201, `admin creates ${role} user`);
      const l = await apiJson("/api/auth/login", {
        method: "POST",
        body: { email, password: "password123" },
      });
      return zAuthRes.parse(l.data);
    };
    const baAuth = await createRoleUser("ba@example.com", "BA", "ba");
    const reviewerAuth = await createRoleUser("reviewer@example.com", "Reviewer", "reviewer");
    const devAuth = await createRoleUser("dev@example.com", "Dev", "dev");

    const docsRes = await fetch(`${baseUrl}/api/documents`, {
      headers: { authorization: `Bearer ${baAuth.token}` },
    });
    const docsList = z.array(z.object({ code: z.string() }).passthrough()).parse(await docsRes.json());
    assert(
      docsList.some((d) => d.code === "ORD-101") && docsList.some((d) => d.code === "COMMON-DATES"),
      "API lists imported documents",
    );

    const searchRes = await fetch(`${baseUrl}/api/search`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${devAuth.token}` },
      body: JSON.stringify({ queries: ["fiscal year"] }),
    });
    const apiSearch = zSearch.parse(await searchRes.json());
    assert(
      apiSearch.passages.some((p) => p.documentCode === "COMMON-DATES"),
      "API full-text search works over shared core",
    );

    // một vòng task hoàn chỉnh qua HTTP theo đúng vai trò: ba tạo → dev làm → reviewer duyệt/đóng
    const newTask = zCreated.parse(
      (
        await apiJson("/api/tasks", {
          method: "POST",
          token: baAuth.token,
          body: { intent: "API roundtrip", scopeDocuments: ["ORD-101"], code: "T-API" },
        })
      ).data,
    );
    assert(newTask.code === "T-API", "BA creates task via API");
    const startApi = z.object({ ready: z.literal(true) }).passthrough().parse(
      (await apiJson("/api/tasks/T-API/start", { method: "POST", token: devAuth.token, body: {} })).data,
    );
    // task tạo sau release v2 nên baseline = 2 → ready ngay
    assert(startApi.ready === true, "dev start_work ready for fresh task", startApi);

    const planApi = zPlan.parse(
      (
        await apiJson("/api/tasks/T-API/plans", {
          method: "POST",
          token: devAuth.token,
          body: {
            summary: "api test plan",
            willDo: ["nothing real"],
            wontDo: [],
            specRefs: ["ORD-101#validation"],
            risk: "low",
            files: ["src/api-test.ts"],
          },
        })
      ).data,
    );
    const apiPlanId = planApi.planId;
    assert(typeof apiPlanId === "number" && planApi.status === "pending", "API plan pending (reviewer policy)");
    if (typeof apiPlanId !== "number") throw new Error("no api planId");

    // dev cannot approve reviewer-gated plan
    const devApproveRes = await apiJson(`/api/tasks/T-API/plans/${apiPlanId}/approve`, {
      method: "POST",
      token: devAuth.token,
      body: { note: "self approve" },
    });
    assert(devApproveRes.status === 403, "dev blocked from approving reviewer-gated plan with 403");

    const approveRes = await apiJson(`/api/tasks/T-API/plans/${apiPlanId}/approve`, {
      method: "POST",
      token: reviewerAuth.token,
      body: { note: "looks fine" },
    });
    assert(approveRes.ok, "reviewer approves plan via API");

    const evApi = zEvidence.parse(
      (
        await apiJson("/api/tasks/T-API/evidence", {
          method: "POST",
          token: devAuth.token,
          body: {
            planId: apiPlanId,
            coverage: [{ section: "validation", status: "DONE", proof: "test evidence" }],
          },
        })
      ).data,
    );
    assert(evApi.accepted === true, "dev submits evidence via API");

    const resultRes = zReport.parse(
      (
        await apiJson("/api/tasks/T-API/result", {
          method: "POST",
          token: devAuth.token,
          body: { summary: "api roundtrip complete" },
        })
      ).data,
    );
    assert(resultRes.status === "in_review", "dev report_result moves to in_review");

    const doneRes = zCreated.parse(
      (await apiJson("/api/tasks/T-API/done", { method: "POST", token: reviewerAuth.token, body: {} })).data,
    );
    assert(doneRes.status === "done", "reviewer closes task via API");

    // reviewer cannot release documents
    const revRel = await apiJson("/api/documents/ORD-101/release", {
      method: "POST",
      token: reviewerAuth.token,
    });
    assert(revRel.status === 403, "reviewer blocked from releasing document with 403");

    // shape sai → 400 có message, không phải 500
    const badRes = await apiJson("/api/tasks", {
      method: "POST",
      token: baAuth.token,
      body: { nope: true },
    });
    assert(badRes.status === 400, "API rejects invalid body with 400");

    // không tìm thấy → 404
    const missRes = await apiJson("/api/documents/NOPE/spec", { token: adminToken });
    assert(missRes.status === 404, "API returns 404 for unknown document");

    // screens qua API
    const scrRes = await apiJson("/api/screens?group=sales", { token: viewerToken });
    const scrRows = z.array(z.object({ code: z.string() }).passthrough()).parse(scrRes.data);
    assert(scrRows.length === 2, "API screens endpoint shares same core data");

    // Personal/MCP token minting, MCP MF_TOKEN RBAC, and token revocation
    const zTokenCreated = z.object({ id: z.string(), token: z.string() }).passthrough();
    const viewerMcpTok = zTokenCreated.parse(
      (await apiJson("/api/auth/tokens", { method: "POST", token: viewerToken, body: { name: "mcp-viewer" } })).data,
    );
    const devMcpTok = zTokenCreated.parse(
      (await apiJson("/api/auth/tokens", { method: "POST", token: devAuth.token, body: { name: "mcp-dev" } })).data,
    );
    assert(viewerMcpTok.token.startsWith("mfp_"), "created personal token has mfp_ prefix");

    const runMcpWithToken = async (tok: string, fn: (c: Client) => Promise<void>) => {
      const c = new Client({ name: "smoke-mcp-auth", version: "0.0.1" });
      const tr = new StdioClientTransport({
        command: tsxBin,
        args: [join(root, "src", "mcp", "main.ts")],
        env: { MF_DATABASE_URL: dbUrl, MF_TOKEN: tok, PATH: process.env.PATH ?? "" },
        cwd: root,
        stderr: "pipe",
      });
      await c.connect(tr);
      try {
        await fn(c);
      } finally {
        await c.close();
      }
    };

    await runMcpWithToken(viewerMcpTok.token, async (vc) => {
      const r1 = await vc.callTool({ name: "get_my_tasks", arguments: {} });
      assert(!r1.isError, "MCP with viewer MF_TOKEN allows read tool get_my_tasks");
      const r2 = await vc.callTool({ name: "start_work", arguments: { taskCode: "T-001" } });
      assert(r2.isError === true, "MCP with viewer MF_TOKEN blocks start_work");
      const r3 = await vc.callTool({ name: "release_document", arguments: { documentCode: "ORD-101" } });
      assert(r3.isError === true, "MCP with viewer MF_TOKEN blocks release_document");
    });

    await runMcpWithToken(devMcpTok.token, async (dc) => {
      const r1 = await dc.callTool({ name: "get_my_tasks", arguments: {} });
      assert(!r1.isError, "MCP with dev MF_TOKEN allows read tool get_my_tasks");
      const r2 = await dc.callTool({ name: "release_document", arguments: { documentCode: "ORD-101" } });
      assert(r2.isError === true, "MCP with dev MF_TOKEN blocks release_document");
    });

    // revoke token + verify 401
    const revokeRes = await apiJson(`/api/auth/tokens/${viewerMcpTok.id}/revoke`, {
      method: "POST",
      token: viewerToken,
    });
    assert(revokeRes.ok, "viewer revokes own personal token");
    const revokedMe = await apiJson("/api/auth/me", { token: viewerMcpTok.token });
    assert(revokedMe.status === 401, "revoked personal token rejected with 401");

    // logout invalidates session token
    const logoutRes = await apiJson("/api/auth/logout", { method: "POST", token: viewerToken });
    assert(logoutRes.ok, "viewer logout succeeds");
    const afterLogoutMe = await apiJson("/api/auth/me", { token: viewerToken });
    assert(afterLogoutMe.status === 401, "session token rejected with 401 after logout");

    // last-admin guard
    const demoteLastAdmin = await apiJson(`/api/users/${adminAuth.user.id}/role`, {
      method: "POST",
      token: adminToken,
      body: { role: "viewer" },
    });
    assert(demoteLastAdmin.status === 400, "cannot demote the last active admin");

    // CLI user list + --as RBAC check
    const cliUsers = cli(["user", "list"]);
    assert(cliUsers.code === 0 && Array.isArray(cliUsers.json), "CLI user list works");
    const cliViewerBlocked = cli(["--as", "viewer@example.com", "doc", "release", "ORD-101"]);
    assert(cliViewerBlocked.code !== 0, "CLI --as viewer blocks doc release");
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
