// api/main.ts — REST API trên cùng core với MCP và CLI, cho web UI sau này.
// Chạy: node src/api/main.ts (hoặc npm run api). Port: MF_PORT hoặc 8787.
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { openDb } from "../core/db.ts";
import {
  documentByCode,
  documentImages,
  importDocument,
  listDocuments,
  mapDocument,
  releaseDocument,
  specDocument,
} from "../core/documents.ts";
import { findDocumentConflicts, searchDocuments } from "../core/docsearch.ts";
import { answerFinding, listFindings, proposeFinding, rejectFinding } from "../core/findings.ts";
import { getGuide } from "../core/guides.ts";
import {
  approvePlan,
  completeTask,
  createTask,
  getGate,
  getMyTasks,
  getTask,
  listTasks,
  rebaseTask,
  rejectPlan,
  reopenTask,
  reportResult,
  reportReview,
  startWork,
  submitEvidence,
  submitPlan,
  taskByCode,
} from "../core/tasks.ts";

// parse body bằng zod; sai shape → 400 với chi tiết lỗi
function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  return schema.parse(data);
}

export function createApi(db: DatabaseSync): Hono {
  const app = new Hono();

  app.onError((err, c) => {
    const message = err instanceof z.ZodError
      ? `invalid request: ${err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`
      : err instanceof Error
        ? err.message
        : String(err);
    const status = /not found/.test(message) ? 404 : err instanceof z.ZodError ? 400 : 500;
    return c.json({ error: message }, status);
  });

  app.get("/api/health", (c) => c.json({ ok: true, name: "mindforge-personal" }));

  // --- documents ---
  app.get("/api/documents", (c) => {
    return c.json(
      listDocuments(db, {
        status: c.req.query("status"),
        type: c.req.query("type"),
      }),
    );
  });

  const zImport = z.object({
    path: z.string(),
    code: z.string().optional(),
    type: z.enum(["design", "common"]).optional(),
    creator: z.string().optional(),
  });
  app.post("/api/documents/import", async (c) => {
    const body = parse(zImport, await c.req.json());
    return c.json(importDocument(db, body.path, body), 201);
  });

  app.post("/api/documents/:code/release", (c) => {
    return c.json(releaseDocument(db, c.req.param("code")));
  });

  app.get("/api/documents/:code/map", (c) => c.json(mapDocument(db, c.req.param("code"))));

  app.get("/api/documents/:code/spec", (c) => {
    return c.json(
      specDocument(db, c.req.param("code"), {
        section: c.req.query("section"),
        maxChars: c.req.query("maxChars") ? Number(c.req.query("maxChars")) : undefined,
      }),
    );
  });

  app.get("/api/documents/:code/images", (c) => {
    return c.json(
      documentImages(db, c.req.param("code"), {
        section: c.req.query("section"),
        image: c.req.query("image") ? Number(c.req.query("image")) : undefined,
      }),
    );
  });

  const zSearch = z.object({
    queries: z.array(z.string()).min(1).max(8),
    documentCodes: z.array(z.string()).optional(),
    limit: z.number().max(30).optional(),
    maxChars: z.number().max(24000).optional(),
  });
  app.post("/api/search", async (c) => {
    return c.json(searchDocuments(db, parse(zSearch, await c.req.json())));
  });

  app.get("/api/conflicts", (c) => {
    return c.json(
      findDocumentConflicts(db, {
        documentCode: c.req.query("documentCode"),
        limit: c.req.query("limit") ? Number(c.req.query("limit")) : undefined,
        offset: c.req.query("offset") ? Number(c.req.query("offset")) : undefined,
      }),
    );
  });

  // --- tasks ---
  app.get("/api/tasks", (c) => {
    const mine = c.req.query("mine");
    if (mine === "1" || mine === "true") return c.json(getMyTasks(db));
    return c.json(listTasks(db, { status: c.req.query("status") }));
  });

  const zTaskNew = z.object({
    code: z.string().optional(),
    intent: z.string(),
    scopeDocuments: z.array(z.string()).optional(),
    scopeScreens: z.array(z.string()).optional(),
    assignee: z.string().optional(),
    due: z.string().optional(),
    issue: z.string().optional(),
    gatePolicy: z.enum(["assignee", "reviewer"]).optional(),
    reviewUrlPrefix: z.string().optional(),
    blockedBy: z.array(z.string()).optional(),
  });
  app.post("/api/tasks", async (c) => {
    const body = parse(zTaskNew, await c.req.json());
    return c.json(createTask(db, body), 201);
  });

  app.get("/api/tasks/:code", (c) => c.json(getTask(db, c.req.param("code"))));

  app.post("/api/tasks/:code/start", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = z.object({ section: z.string().optional() }).parse(body);
    return c.json(startWork(db, { taskCode: c.req.param("code"), section: parsed.section }));
  });

  const zPlan = z.object({
    summary: z.string(),
    willDo: z.array(z.string()),
    wontDo: z.array(z.string()).default([]),
    specRefs: z.array(z.string()).default([]),
    risk: z.enum(["low", "medium", "high"]),
    files: z.array(z.string()).optional(),
    checks: z.array(z.object({ name: z.string(), command: z.string() })).optional(),
    questions: z.array(z.string()).optional(),
    lenses: z.array(z.string()).optional(),
  });
  app.post("/api/tasks/:code/plans", async (c) => {
    const body = parse(zPlan, await c.req.json());
    return c.json(submitPlan(db, { taskCode: c.req.param("code"), ...body }));
  });

  const zDecision = z.object({ note: z.string().optional() });
  app.post("/api/tasks/:code/plans/:planId/approve", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = zDecision.parse(body);
    return c.json(
      approvePlan(db, {
        taskCode: c.req.param("code"),
        planId: Number(c.req.param("planId")),
        note: parsed.note,
        decidedBy: "reviewer-api",
      }),
    );
  });

  app.post("/api/tasks/:code/plans/:planId/reject", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = zDecision.parse(body);
    return c.json(
      rejectPlan(db, {
        taskCode: c.req.param("code"),
        planId: Number(c.req.param("planId")),
        note: parsed.note,
      }),
    );
  });

  app.get("/api/tasks/:code/gate", (c) => c.json(getGate(db, c.req.param("code"))));

  const zEvidence = z.object({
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
  });
  app.post("/api/tasks/:code/evidence", async (c) => {
    const body = parse(zEvidence, await c.req.json());
    return c.json(submitEvidence(db, { taskCode: c.req.param("code"), ...body }));
  });

  const zReview = z.object({
    reviewUrls: z.array(z.string()).min(1).max(20),
    note: z.string().optional(),
  });
  app.post("/api/tasks/:code/review", async (c) => {
    const body = parse(zReview, await c.req.json());
    return c.json(reportReview(db, { taskCode: c.req.param("code"), ...body }));
  });

  const zResult = z.object({
    summary: z.string(),
    noMrReason: z.string().optional(),
  });
  app.post("/api/tasks/:code/result", async (c) => {
    const body = parse(zResult, await c.req.json());
    return c.json(reportResult(db, { taskCode: c.req.param("code"), ...body }));
  });

  app.post("/api/tasks/:code/rebase", (c) => c.json(rebaseTask(db, c.req.param("code"))));

  app.post("/api/tasks/:code/done", (c) => {
    const task = completeTask(db, c.req.param("code"));
    return c.json({ code: task.code, status: task.status });
  });

  app.post("/api/tasks/:code/reopen", (c) => {
    const task = reopenTask(db, c.req.param("code"));
    return c.json({ code: task.code, status: task.status });
  });

  // --- findings ---
  app.get("/api/findings", (c) => {
    let taskId: string | undefined;
    const taskCode = c.req.query("task");
    if (taskCode) {
      const task = taskByCode(db, taskCode);
      if (!task) throw new Error(`task not found: ${taskCode}`);
      taskId = task.id;
    }
    return c.json(listFindings(db, { taskId, status: c.req.query("status") }));
  });

  const zFinding = z.object({
    taskCode: z.string(),
    section: z.string(),
    kind: z.enum(["missing", "wrong", "conflict"]),
    description: z.string(),
    options: z.array(z.string()).min(1).max(4),
    quote: z.string().optional(),
    against: z.string().optional(),
    evidence: z.string().optional(),
    documentCode: z.string().optional(),
  });
  app.post("/api/findings", async (c) => {
    const { taskCode, documentCode, ...rest } = parse(zFinding, await c.req.json());
    const task = taskByCode(db, taskCode);
    if (!task) throw new Error(`task not found: ${taskCode}`);
    let documentId: string | undefined;
    if (documentCode) {
      const doc = documentByCode(db, documentCode);
      if (!doc) throw new Error(`document not found: ${documentCode}`);
      documentId = doc.id;
    }
    return c.json(proposeFinding(db, { taskId: task.id, documentId, ...rest }), 201);
  });

  app.post("/api/findings/:id/answer", async (c) => {
    const body = z.object({ answer: z.string() }).parse(await c.req.json());
    return c.json(answerFinding(db, Number(c.req.param("id")), body.answer));
  });

  app.post("/api/findings/:id/reject", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const parsed = z.object({ note: z.string().optional() }).parse(body);
    return c.json(rejectFinding(db, Number(c.req.param("id")), parsed.note));
  });

  // --- guides ---
  app.get("/api/guides/:topic", (c) => c.json(getGuide(c.req.param("topic"))));

  return app;
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  const port = Number(process.env.MF_PORT ?? 8787);
  const app = createApi(openDb());
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`mindforge-personal api listening on http://localhost:${info.port}`);
  });
}
