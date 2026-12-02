// api.controller.ts — REST surface cho web UI (và client khác) trên cùng core với MCP/CLI.
// Mọi route chỉ là transport mỏng: parse zod -> gọi core service -> serialize.
// Lỗi trả về { error } thay vì format mặc định của Nest để web api.ts đọc được.
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Inject,
  Post,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import type { AuthUser } from "../core/auth.service.ts";
import { hasPermission } from "../core/rbac.ts";
import { DocumentsService } from "../core/documents.service.ts";
import { DocSearchService } from "../core/docsearch.service.ts";
import { FindingsService } from "../core/findings.service.ts";
import { TasksService } from "../core/tasks.service.ts";
import { ScreensService } from "../core/screens.service.ts";
import { CurrentUser, Public, RequirePermissions } from "./auth.guard.ts";
import { parseOr400 } from "./validate.ts";

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return value == null ? null : String(value);
}

// serialize row postgres: Date -> ISO string, còn lại giữ nguyên snake_case
function ser<T extends object>(row: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v instanceof Date ? v.toISOString() : v;
  }
  return out;
}

@Controller()
export class ApiController {
  constructor(
    @Inject(DocumentsService) private readonly documents: DocumentsService,
    @Inject(DocSearchService) private readonly docsearch: DocSearchService,
    @Inject(FindingsService) private readonly findings: FindingsService,
    @Inject(TasksService) private readonly tasks: TasksService,
    @Inject(ScreensService) private readonly screens: ScreensService,
  ) {}

  @Public()
  @Get("api/health")
  health() {
    return { ok: true, service: "mindforge-personal", now: iso(new Date()) };
  }

  // ---- documents ----

  @RequirePermissions("read")
  @Get("api/documents")
  async listDocuments() {
    const rows = await this.documents.list();
    return rows.map(ser);
  }

  @RequirePermissions("read")
  @Get("api/documents/:code/map")
  async documentMap(@Param("code") code: string) {
    return this.documents.map(decodeURIComponent(code));
  }

  @RequirePermissions("read")
  @Get("api/documents/:code/spec")
  async documentSpec(@Param("code") code: string, @Query("section") section?: string) {
    return this.documents.spec(decodeURIComponent(code), { section });
  }

  @RequirePermissions("doc:write")
  @Post("api/documents/:code/release")
  @HttpCode(HttpStatus.OK)
  async releaseDocument(@Param("code") code: string) {
    return this.documents.release(decodeURIComponent(code));
  }

  @RequirePermissions("doc:write")
  @Post("api/documents/import")
  @HttpCode(HttpStatus.OK)
  async importDocument(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parseOr400(
      z.object({
        path: z.string().min(1),
        code: z.string().optional(),
        type: z.enum(["design", "common"]).optional(),
      }),
      body,
    );
    const doc = await this.documents.import(input.path, {
      code: input.code,
      type: input.type,
      creator: user.email,
    });
    return ser(doc);
  }

  // ---- search + conflicts ----

  @RequirePermissions("read")
  @Post("api/search")
  @HttpCode(HttpStatus.OK)
  async search(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        queries: z.array(z.string().min(1)).min(1),
        documentCodes: z.array(z.string()).optional(),
        limit: z.number().optional(),
        maxChars: z.number().optional(),
      }),
      body,
    );
    return this.docsearch.search(input);
  }

  @RequirePermissions("read")
  @Get("api/conflicts")
  async conflicts(@Query("documentCode") documentCode?: string) {
    return this.docsearch.findConflicts({ documentCode });
  }

  // ---- tasks ----

  @RequirePermissions("read")
  @Get("api/tasks")
  async listTasks() {
    return this.tasks.list();
  }

  @RequirePermissions("task:create")
  @Post("api/tasks")
  async createTask(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        code: z.string().optional(),
        intent: z.string().min(1),
        scopeDocuments: z.array(z.string()).default([]),
        scopeScreens: z.array(z.string()).default([]),
        assignee: z.string().optional(),
        due: z.string().optional(),
        issue: z.string().optional(),
        gatePolicy: z.enum(["assignee", "reviewer"]).optional(),
        blockedBy: z.array(z.string()).default([]),
      }),
      body,
    );
    const task = await this.tasks.create(input);
    return { ...ser(task), code: task.code, status: task.status };
  }

  @RequirePermissions("read")
  @Get("api/tasks/:code")
  async getTask(@Param("code") code: string) {
    return this.tasks.get(code);
  }

  @RequirePermissions("read")
  @Get("api/tasks/:code/gate")
  async getGate(@Param("code") code: string) {
    return this.tasks.gate(code);
  }

  @RequirePermissions("task:work")
  @Post("api/tasks/:code/start")
  @HttpCode(HttpStatus.OK)
  async startTask(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ section: z.string().optional() }).optional(), body ?? {});
    return this.tasks.startWork({ taskCode: code, section: input?.section });
  }

  @Post("api/tasks/:code/plans/:planId/approve")
  @HttpCode(HttpStatus.OK)
  async approvePlan(
    @CurrentUser() user: AuthUser,
    @Param("code") code: string,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const task = await this.tasks.byCode(code);
    if (!task) throw new Error(`task not found: ${code}`);
    const canApprove =
      hasPermission(user.role, "task:review") ||
      (hasPermission(user.role, "task:work") && task.gate_policy === "assignee");
    if (!canApprove) {
      throw new ForbiddenException("Insufficient permissions to approve this plan");
    }
    const input = parseOr400(z.object({ note: z.string().optional() }).optional(), body ?? {});
    return this.tasks.approvePlan({
      taskCode: code,
      planId: Number(planId),
      note: input?.note,
      decidedBy: user.email,
    });
  }

  @RequirePermissions("task:review")
  @Post("api/tasks/:code/plans/:planId/reject")
  @HttpCode(HttpStatus.OK)
  async rejectPlan(
    @Param("code") code: string,
    @Param("planId") planId: string,
    @Body() body: unknown,
  ) {
    const input = parseOr400(z.object({ note: z.string().optional() }).optional(), body ?? {});
    return this.tasks.rejectPlan({ taskCode: code, planId: Number(planId), note: input?.note });
  }

  @RequirePermissions("task:rebase")
  @Post("api/tasks/:code/rebase")
  @HttpCode(HttpStatus.OK)
  async rebaseTask(@Param("code") code: string) {
    return this.tasks.rebase(code);
  }

  @RequirePermissions("task:review")
  @Post("api/tasks/:code/done")
  @HttpCode(HttpStatus.OK)
  async doneTask(@Param("code") code: string) {
    return ser(await this.tasks.complete(code));
  }

  @RequirePermissions("task:review")
  @Post("api/tasks/:code/reopen")
  @HttpCode(HttpStatus.OK)
  async reopenTask(@Param("code") code: string) {
    return ser(await this.tasks.reopen(code));
  }

  @RequirePermissions("task:work")
  @Post("api/tasks/:code/plans")
  async submitPlan(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(
      z.object({
        summary: z.string().min(1),
        willDo: z.array(z.string()).min(1),
        wontDo: z.array(z.string()).default([]),
        specRefs: z.array(z.string()).default([]),
        risk: z.enum(["low", "medium", "high"]),
        files: z.array(z.string()).optional(),
        checks: z.array(z.object({ name: z.string(), command: z.string() })).optional(),
        questions: z.array(z.string()).optional(),
        lenses: z.array(z.string()).optional(),
      }),
      body,
    );
    return this.tasks.submitPlan({ taskCode: code, ...input });
  }

  @RequirePermissions("task:work")
  @Post("api/tasks/:code/evidence")
  async submitEvidence(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(
      z.object({
        planId: z.number().int(),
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
      }),
      body,
    );
    return this.tasks.submitEvidence({ taskCode: code, ...input });
  }

  @RequirePermissions("task:work")
  @Post("api/tasks/:code/review")
  @HttpCode(HttpStatus.OK)
  async reportReview(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(
      z.object({ reviewUrls: z.array(z.string()).min(1).max(20), note: z.string().optional() }),
      body,
    );
    return this.tasks.reportReview({ taskCode: code, ...input });
  }

  @RequirePermissions("task:work")
  @Post("api/tasks/:code/result")
  @HttpCode(HttpStatus.OK)
  async reportResult(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(
      z.object({ summary: z.string().min(1), noMrReason: z.string().optional() }),
      body,
    );
    return this.tasks.reportResult({ taskCode: code, ...input });
  }

  // ---- findings ----

  @RequirePermissions("read")
  @Get("api/findings")
  async listFindings(@Query("status") status?: string) {
    return this.findings.list({ status });
  }

  @RequirePermissions("finding:propose")
  @Post("api/findings")
  async proposeFinding(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        taskCode: z.string().min(1),
        section: z.string().min(1),
        kind: z.enum(["missing", "wrong", "conflict"]),
        description: z.string().min(1),
        options: z.array(z.string()).min(1).max(4),
        quote: z.string().optional(),
        against: z.string().optional(),
        evidence: z.string().optional(),
        documentCode: z.string().optional(),
      }),
      body,
    );
    const task = await this.tasks.byCode(input.taskCode);
    if (!task) throw new Error(`task not found: ${input.taskCode}`);
    let documentId: string | undefined;
    if (input.documentCode) {
      const doc = await this.documents.byCode(input.documentCode);
      if (!doc) throw new Error(`document not found: ${input.documentCode}`);
      documentId = doc.id;
    }
    return this.findings.propose({
      taskId: task.id,
      documentId,
      section: input.section,
      kind: input.kind,
      description: input.description,
      options: input.options,
      quote: input.quote,
      against: input.against,
      evidence: input.evidence,
    });
  }

  @RequirePermissions("finding:decide")
  @Post("api/findings/:id/answer")
  @HttpCode(HttpStatus.OK)
  async answerFinding(@Param("id") id: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ answer: z.string().min(1) }), body);
    return this.findings.answer(Number(id), input.answer);
  }

  @RequirePermissions("finding:decide")
  @Post("api/findings/:id/reject")
  @HttpCode(HttpStatus.OK)
  async rejectFinding(@Param("id") id: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ note: z.string().optional() }).optional(), body ?? {});
    return this.findings.reject(Number(id), input?.note);
  }

  // ---- screens (khối B) ----

  @RequirePermissions("read")
  @Get("api/screens")
  async listScreens(
    @Query("group") group?: string,
    @Query("type") type?: string,
    @Query("status") status?: string,
  ) {
    const rows = await this.screens.list({ group, type, status });
    return rows.map(ser);
  }

  @RequirePermissions("screen:write")
  @Post("api/screens")
  async upsertScreen(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        code: z.string().min(1),
        name: z.string().min(1),
        type: z.enum(["detail", "list", "report", "input"]).optional(),
        module: z.string().optional(),
        description: z.string().optional(),
        status: z.enum(["active", "deprecated"]).optional(),
        parentCode: z.string().nullable().optional(),
        uiLink: z.string().optional(),
        isEntry: z.boolean().optional(),
      }),
      body,
    );
    return ser(await this.screens.upsert(input));
  }

  @RequirePermissions("screen:write")
  @Post("api/screens/import")
  @HttpCode(HttpStatus.OK)
  async importScreens(@Body() body: unknown) {
    const input = parseOr400(z.object({ path: z.string().min(1) }), body);
    return this.screens.importCsv(input.path);
  }

  @RequirePermissions("read")
  @Get("api/screens/map")
  async systemMap() {
    return this.screens.mapSystem();
  }

  @RequirePermissions("read")
  @Get("api/screens/:code")
  async getScreen(@Param("code") code: string) {
    return this.screens.spec(code);
  }

  @RequirePermissions("read")
  @Get("api/screens/:code/map")
  async screenMap(@Param("code") code: string) {
    return this.screens.map(code);
  }

  @RequirePermissions("read")
  @Get("api/screens/:code/impact")
  async screenImpact(@Param("code") code: string) {
    return this.screens.mapImpact(code);
  }

  @RequirePermissions("screen:write")
  @Post("api/screens/:code/deprecate")
  @HttpCode(HttpStatus.OK)
  async deprecateScreen(@Param("code") code: string) {
    return ser(await this.screens.deprecate(code));
  }

  @RequirePermissions("screen:write")
  @Post("api/screens/:code/documents")
  @HttpCode(HttpStatus.OK)
  async linkDocument(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ documentCode: z.string().min(1) }), body);
    await this.screens.linkDocument(code, input.documentCode);
    return { linked: true };
  }

  @RequirePermissions("screen:write")
  @Post("api/screens/:code/documents/detach")
  @HttpCode(HttpStatus.OK)
  async unlinkDocument(@Param("code") code: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ documentCode: z.string().min(1) }), body);
    await this.screens.unlinkDocument(code, input.documentCode);
    return { linked: false };
  }

  @RequirePermissions("screen:write")
  @Post("api/screens/transitions")
  async addTransition(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        fromScreen: z.string().min(1),
        toScreen: z.string().min(1),
        trigger: z.string().optional(),
        condition: z.string().optional(),
        kind: z.string().optional(),
        role: z.enum(["main", "side"]).optional(),
      }),
      body,
    );
    await this.screens.addTransition(input);
    return { added: true };
  }
}

