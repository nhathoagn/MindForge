// mcp/main.ts — MCP server qua stdio. Mỗi tool là một hàm mỏng gọi core; output là JSON text.
// Chạy: node src/mcp/main.ts (hoặc npm run mcp). Database: MF_DB hoặc ~/.mindforge/mindforge.db
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { openDb } from "../core/db.ts";
import {
  documentByCode,
  documentImages,
  mapDocument,
  releaseDocument,
  specDocument,
} from "../core/documents.ts";
import { findDocumentConflicts, searchDocuments } from "../core/docsearch.ts";
import { proposeFinding } from "../core/findings.ts";
import { getGuide, GUIDE_TOPICS } from "../core/guides.ts";
import {
  approvePlan,
  getGate,
  getMyTasks,
  getTask,
  reportResult,
  reportReview,
  startWork,
  submitEvidence,
  submitPlan,
  taskByCode,
} from "../core/tasks.ts";

const INSTRUCTIONS = `Personal design-knowledge base with a gated task workflow.

Read in two steps: map_document gives a short outline with section anchors and hashes; spec_document gives exact text per section. Agents only see released documents.

Task workflow: get_my_tasks, then start_work, then follow the workflow and gate.next returned by the server. When the spec is missing, wrong, or conflicting, use propose_finding instead of guessing.`;

function json(data: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function createServer(): McpServer {
  const db = openDb();
  const server = new McpServer(
    { name: "mindforge-personal", version: "0.1.0" },
    { instructions: INSTRUCTIONS },
  );

  // --- khối A: kho tài liệu ---

  server.registerTool(
    "map_document",
    {
      description:
        "Outline of a released document: sections with anchors, sizes and hashes, plus citations. Read this before spec_document.",
      inputSchema: { documentCode: z.string() },
    },
    ({ documentCode }) => json(mapDocument(db, documentCode)),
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
    ({ documentCode, section, maxChars }) =>
      json(specDocument(db, documentCode, { section, maxChars })),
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
    ({ queries, documentCodes, limit, maxChars }) =>
      json(searchDocuments(db, { queries, documentCodes, limit, maxChars })),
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
    ({ documentCode, limit, offset }) =>
      json(findDocumentConflicts(db, { documentCode, limit, offset })),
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
    ({ documentCode, section, image }) =>
      json(documentImages(db, documentCode, { section, image })),
  );

  // --- khối C: luồng task có gate ---

  server.registerTool(
    "get_my_tasks",
    {
      description:
        "Your unfinished tasks in dependency order, each with its next step and what blocks it.",
      inputSchema: {},
    },
    () => json(getMyTasks(db)),
  );

  server.registerTool(
    "get_task",
    {
      description: "Read-only detail of one task: intent, scopes, baseline, findings.",
      inputSchema: { taskCode: z.string() },
    },
    ({ taskCode }) => json(getTask(db, taskCode)),
  );

  server.registerTool(
    "start_work",
    {
      description:
        "Load the work package at the task baseline release. Returns ready:false with the cause when blocked, unreleased, or changed.",
      inputSchema: {
        taskCode: z.string(),
        section: z.string().optional(),
        scopeTargetId: z.string().optional(),
      },
    },
    ({ taskCode, section }) => json(startWork(db, { taskCode, section })),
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
    ({ taskCode, ...rest }) => json(submitPlan(db, { taskCode, ...rest })),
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
    ({ taskCode, planId, note }) => {
      const task = taskByCode(db, taskCode);
      if (!task) throw new Error(`task not found: ${taskCode}`);
      if (task.gate_policy !== "assignee") {
        throw new Error(
          `gate policy is reviewer: approve on the CLI instead (node src/cli.ts task approve ${taskCode} ${planId})`,
        );
      }
      return json(approvePlan(db, { taskCode, planId, note, decidedBy: "assignee-via-mcp" }));
    },
  );

  server.registerTool(
    "get_gate",
    {
      description:
        "Current gate state: latest plan with decision, evidence count, and the next step with its actor.",
      inputSchema: { taskCode: z.string() },
    },
    ({ taskCode }) => json(getGate(db, taskCode)),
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
    (input) => json(submitEvidence(db, input)),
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
    ({ taskCode, reviewUrls, note }) => json(reportReview(db, { taskCode, reviewUrls, note })),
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
    ({ taskCode, summary, noMrReason }) => json(reportResult(db, { taskCode, summary, noMrReason })),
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
    ({ taskCode, documentCode, ...rest }) => {
      const task = taskByCode(db, taskCode);
      if (!task) throw new Error(`task not found: ${taskCode}`);
      let documentId: string | undefined;
      if (documentCode) {
        const doc = documentByCode(db, documentCode);
        if (!doc) throw new Error(`document not found: ${documentCode}`);
        documentId = doc.id;
      }
      return json(proposeFinding(db, { taskId: task.id, documentId, ...rest }));
    },
  );

  server.registerTool(
    "get_guide",
    {
      description: `Guidance text. Topics: ${GUIDE_TOPICS.join(", ")}`,
      inputSchema: { topic: z.string() },
    },
    ({ topic }) => json(getGuide(topic)),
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
    ({ documentCode }) => json(releaseDocument(db, documentCode)),
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  await server.connect(new StdioServerTransport());
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
