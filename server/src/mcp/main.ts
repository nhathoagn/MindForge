// mcp/main.ts — MCP server qua stdio. Mỗi tool là một hàm mỏng gọi core; output là JSON text.
// Core resolve qua Nest application context (cùng DI với REST API và CLI).
// Chạy: npx tsx src/mcp/main.ts (hoặc npm run mcp). Database: MF_DATABASE_URL. Token: MF_TOKEN.
import "reflect-metadata";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createCore, type Core } from "../core/bootstrap.ts";
import { getGuide, GUIDE_TOPICS } from "../core/guides.ts";
import { assertPermission, hasPermission, type Permission, type Role } from "../core/rbac.ts";

const INSTRUCTIONS = `Personal design-knowledge base with a gated task workflow.

Read in two steps: map_document gives a short outline with section anchors and hashes; spec_document gives exact text per section. Agents only see released documents.

Task workflow: get_my_tasks, then start_work, then follow the workflow and gate.next returned by the server. When the spec is missing, wrong, or conflicting, use propose_finding instead of guessing.`;

function json(data: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function createServer(core: Core, opts: { token?: string } = {}): McpServer {
  const server = new McpServer(
    { name: "mindforge-personal", version: "0.1.0" },
    { instructions: INSTRUCTIONS },
  );

  async function resolveActor(
    perm: Permission | null,
    toolName: string,
  ): Promise<{ email: string; role: Role }> {
    if (!opts.token) {
      return { email: "local-mcp", role: "admin" };
    }
    const user = await core.auth.authenticateToken(opts.token);
    if (!user) {
      throw new Error("unauthorized: invalid or revoked MF_TOKEN");
    }
    if (perm) {
      assertPermission(user, perm, toolName);
    }
    return { email: user.email, role: user.role };
  }

  // --- khối A: kho tài liệu ---

  server.registerTool(
    "map_document",
    {
      description:
        "Outline of a released document: sections with anchors, sizes and hashes, plus citations. Read this before spec_document.",
      inputSchema: { documentCode: z.string() },
    },
    async ({ documentCode }) => {
      await resolveActor("read", "map_document");
      return json(await core.documents.map(documentCode));
    },
  );

  server.registerTool(
    "spec_document",
    {
      description:
        "Exact markdown of a released document, whole or one section. Unreleased documents return metadata only.",
      inputSchema: {
        documentCode: z.string(),
        section: z.string().optional(),
        maxChars: z.number().optional(),
      },
    },
    async ({ documentCode, section, maxChars }) => {
      await resolveActor("read", "spec_document");
      return json(await core.documents.spec(documentCode, { section, maxChars }));
    },
  );

  server.registerTool(
    "search_documents",
    {
      description:
        "Full-text search over released sections (trigram index, substring and CJK friendly). Returns passages with reasons, plus unreleased drafts that match.",
      inputSchema: {
        queries: z.array(z.string()).min(1).max(8),
        documentCodes: z.array(z.string()).optional(),
        limit: z.number().max(30).optional(),
        maxChars: z.number().max(24000).optional(),
      },
    },
    async ({ queries, documentCodes, limit, maxChars }) => {
      await resolveActor("read", "search_documents");
      return json(await core.docsearch.search({ queries, documentCodes, limit, maxChars }));
    },
  );

  server.registerTool(
    "find_document_conflicts",
    {
      description:
        "Scan released documents for contradictions: same words with different numbers or dates, and table rows differing in one cell.",
      inputSchema: {
        documentCode: z.string().optional(),
        limit: z.number().optional(),
        offset: z.number().optional(),
      },
    },
    async ({ documentCode, limit, offset }) => {
      await resolveActor("read", "find_document_conflicts");
      return json(await core.docsearch.findConflicts({ documentCode, limit, offset }));
    },
  );

  server.registerTool(
    "document_images",
    {
      description:
        "List image references in a released document with resolved paths. Pass image (1-based) to also get base64 content.",
      inputSchema: {
        documentCode: z.string(),
        section: z.string().optional(),
        image: z.number().optional(),
      },
    },
    async ({ documentCode, section, image }) => {
      await resolveActor("read", "document_images");
      return json(await core.documents.images(documentCode, { section, image }));
    },
  );

  // --- khối B: màn hình và đồ thị ---

  server.registerTool(
    "list_screens",
    {
      description: "List screens with module, type and status. Filter by group (module), type or status.",
      inputSchema: {
        group: z.string().optional(),
        type: z.string().optional(),
        status: z.string().optional(),
      },
    },
    async ({ group, type, status }) => {
      await resolveActor("read", "list_screens");
      return json(await core.screens.list({ group, type, status }));
    },
  );

  server.registerTool(
    "map_screen",
    {
      description:
        "Neighborhood of one screen: incoming/outgoing transitions, sub-screens, linked documents.",
      inputSchema: { screenCode: z.string() },
    },
    async ({ screenCode }) => {
      await resolveActor("read", "map_screen");
      return json(await core.screens.map(screenCode));
    },
  );

  server.registerTool(
    "spec_screen",
    {
      description:
        "Detail of one screen: description, linked documents with their latest release, all touching transitions.",
      inputSchema: { screenCode: z.string() },
    },
    async ({ screenCode }) => {
      await resolveActor("read", "spec_screen");
      return json(await core.screens.spec(screenCode));
    },
  );

  server.registerTool(
    "map_system",
    {
      description:
        "Whole system map: screens grouped by module plus every transition edge. Feed this to a graph renderer.",
      inputSchema: {},
    },
    async () => {
      await resolveActor("read", "map_system");
      return json(await core.screens.mapSystem());
    },
  );

  server.registerTool(
    "map_impact",
    {
      description:
        "Impact analysis from one screen: BFS over outgoing transitions up to maxDepth, plus high-degree checkpoints worth manual testing.",
      inputSchema: {
        screenCode: z.string(),
        maxDepth: z.number().min(1).max(5).optional(),
      },
    },
    async ({ screenCode, maxDepth }) => {
      await resolveActor("read", "map_impact");
      return json(await core.screens.mapImpact(screenCode, { maxDepth }));
    },
  );

  server.registerTool(
    "screen_images",
    {
      description:
        "UI references of a screen: Figma/ui links and image paths. Pass image (1-based) to also get base64 content of a local file.",
      inputSchema: {
        screenCode: z.string(),
        image: z.number().optional(),
      },
    },
    async ({ screenCode, image }) => {
      await resolveActor("read", "screen_images");
      return json(await core.screens.images(screenCode, { image }));
    },
  );

  // --- khối C: luồng task có gate ---

  server.registerTool(
    "get_my_tasks",
    {
      description:
        "Your unfinished tasks in dependency order, each with its next step and what blocks it.",
      inputSchema: {},
    },
    async () => {
      await resolveActor("read", "get_my_tasks");
      return json(await core.tasks.myTasks());
    },
  );

  server.registerTool(
    "get_task",
    {
      description: "Read-only detail of one task: intent, scopes, baseline, findings.",
      inputSchema: { taskCode: z.string() },
    },
    async ({ taskCode }) => {
      await resolveActor("read", "get_task");
      return json(await core.tasks.get(taskCode));
    },
  );

  server.registerTool(
    "start_work",
    {
      description:
        "Load the work package at the task baseline release. Returns ready:false with the cause when blocked, unreleased, or changed.",
      inputSchema: {
        taskCode: z.string(),
        section: z.string().optional(),
      },
    },
    async ({ taskCode, section }) => {
      await resolveActor("task:work", "start_work");
      return json(await core.tasks.startWork({ taskCode, section }));
    },
  );

  server.registerTool(
    "submit_plan",
    {
      description:
        "Submit the implementation plan. Identical plans return duplicate:true. A changed plan needs fresh approval. Low assessed risk with files may auto-approve under policy assignee.",
      inputSchema: {
        taskCode: z.string(),
        summary: z.string(),
        willDo: z.array(z.string()),
        wontDo: z.array(z.string()).default([]),
        specRefs: z.array(z.string()).default([]),
        risk: z.enum(["low", "medium", "high"]),
        files: z.array(z.string()).optional(),
        checks: z
          .array(z.object({ name: z.string(), command: z.string() }))
          .optional(),
        questions: z.array(z.string()).optional(),
        lenses: z.array(z.string()).optional(),
      },
    },
    async ({ taskCode, ...rest }) => {
      await resolveActor("task:work", "submit_plan");
      return json(await core.tasks.submitPlan({ taskCode, ...rest }));
    },
  );

  server.registerTool(
    "approve_plan",
    {
      description:
        "Approve a pending plan. Only call this after the user has seen the plan and said yes. Only valid when the task gate policy is assignee.",
      inputSchema: {
        taskCode: z.string(),
        planId: z.number(),
        note: z.string().optional(),
      },
    },
    async ({ taskCode, planId, note }) => {
      const actor = await resolveActor(null, "approve_plan");
      if (!hasPermission(actor.role, "task:work") && !hasPermission(actor.role, "task:review")) {
        assertPermission(actor, "task:work", "approve_plan");
      }
      const task = await core.tasks.byCode(taskCode);
      if (!task) throw new Error(`task not found: ${taskCode}`);
      if (task.gate_policy !== "assignee") {
        throw new Error(
          `gate policy is reviewer: approve on the CLI instead (node src/cli/main.ts task approve ${taskCode} ${planId})`,
        );
      }
      const decidedBy = opts.token ? actor.email : "assignee-via-mcp";
      return json(await core.tasks.approvePlan({ taskCode, planId, note, decidedBy }));
    },
  );

  server.registerTool(
    "get_gate",
    {
      description:
        "Current gate state: latest plan with decision, evidence count, and the next step with its actor.",
      inputSchema: { taskCode: z.string() },
    },
    async ({ taskCode }) => {
      await resolveActor("read", "get_gate");
      return json(await core.tasks.gate(taskCode));
    },
  );

  server.registerTool(
    "submit_evidence",
    {
      description:
        "Submit evidence for an approved plan: per-section coverage, real check results, commit. Non-empty outsideFiles rejects the evidence.",
      inputSchema: {
        taskCode: z.string(),
        planId: z.number(),
        commitSha: z.string().optional(),
        coverage: z.array(
          z.object({
            section: z.string(),
            status: z.enum(["DONE", "PARTIAL", "NOT_DONE"]),
            proof: z.string().optional(),
          }),
        ),
        checks: z
          .array(
            z.object({
              name: z.string(),
              command: z.string(),
              exitCode: z.number(),
              excerpt: z.string().optional(),
            }),
          )
          .optional(),
        outsideFiles: z.array(z.string()).optional(),
      },
    },
    async (input) => {
      await resolveActor("task:work", "submit_evidence");
      return json(await core.tasks.submitEvidence(input));
    },
  );

  server.registerTool(
    "report_review",
    {
      description:
        "Finish with review links (merge requests). Links must match the project's host prefix when configured.",
      inputSchema: {
        taskCode: z.string(),
        reviewUrls: z.array(z.string()).min(1).max(20),
        note: z.string().optional(),
      },
    },
    async ({ taskCode, reviewUrls, note }) => {
      await resolveActor("task:work", "report_review");
      return json(await core.tasks.reportReview({ taskCode, reviewUrls, note }));
    },
  );

  server.registerTool(
    "report_result",
    {
      description:
        "Finish a task that has no merge request (analysis, investigation). The summary is the result.",
      inputSchema: {
        taskCode: z.string(),
        summary: z.string(),
        noMrReason: z.string().optional(),
      },
    },
    async ({ taskCode, summary, noMrReason }) => {
      await resolveActor("task:work", "report_result");
      return json(await core.tasks.reportResult({ taskCode, summary, noMrReason }));
    },
  );

  // --- khối D: phản hồi + hướng dẫn ---

  server.registerTool(
    "propose_finding",
    {
      description:
        "Report that the spec is missing, wrong, or conflicting. You never edit the spec; the BA answers or a new release closes the finding.",
      inputSchema: {
        taskCode: z.string(),
        section: z.string(),
        kind: z.enum(["missing", "wrong", "conflict"]),
        description: z.string(),
        options: z.array(z.string()).min(1).max(4),
        quote: z.string().optional(),
        against: z.string().optional(),
        evidence: z.string().optional(),
        documentCode: z.string().optional(),
      },
    },
    async ({ taskCode, documentCode, ...rest }) => {
      await resolveActor("finding:propose", "propose_finding");
      const task = await core.tasks.byCode(taskCode);
      if (!task) throw new Error(`task not found: ${taskCode}`);
      let documentId: string | undefined;
      if (documentCode) {
        const doc = await core.documents.byCode(documentCode);
        if (!doc) throw new Error(`document not found: ${documentCode}`);
        documentId = doc.id;
      }
      return json(await core.findings.propose({ taskId: task.id, documentId, ...rest }));
    },
  );

  server.registerTool(
    "get_guide",
    {
      description: `Guidance text. Topics: ${GUIDE_TOPICS.join(", ")}`,
      inputSchema: { topic: z.string() },
    },
    async ({ topic }) => {
      await resolveActor("read", "get_guide");
      return json(getGuide(topic));
    },
  );

  // release_document qua MCP để agent cũng release được khi người dùng yêu cầu;
  // luồng thường là BA release bằng CLI.
  server.registerTool(
    "release_document",
    {
      description:
        "Release the current draft of a document as a new immutable version. Only call when the user asks for a release.",
      inputSchema: { documentCode: z.string() },
    },
    async ({ documentCode }) => {
      await resolveActor("doc:write", "release_document");
      return json(await core.documents.release(documentCode));
    },
  );

  return server;
}

async function main(): Promise<void> {
  const { app, core } = await createCore();
  const token = process.env.MF_TOKEN?.trim() || undefined;
  if (!token && process.env.MF_REQUIRE_MCP_AUTH === "true") {
    console.error("error: MF_TOKEN is required when MF_REQUIRE_MCP_AUTH=true");
    await app.close();
    process.exit(1);
  }
  if (token) {
    const user = await core.auth.authenticateToken(token);
    if (!user) {
      console.error("error: invalid or revoked MF_TOKEN");
      await app.close();
      process.exit(1);
    }
  }
  const server = createServer(core, { token });
  await server.connect(new StdioServerTransport());
  // giữ app sống; tiến trình chết khi transport đóng (client ngắt)
  void app;
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
