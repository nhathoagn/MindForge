// cli/main.ts — lối vào cho BA và người duyệt. Agent dùng MCP; người dùng dùng CLI này.
// Chạy: node src/cli/main.ts <lệnh> [tham số]. Database: MF_DB hoặc ~/.mindforge/mindforge.db
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "../core/db.ts";
import { importDocument, listDocuments, mapDocument, releaseDocument, specDocument } from "../core/documents.ts";
import { answerFinding, listFindings, rejectFinding } from "../core/findings.ts";
import {
  addBlocker,
  approvePlan,
  completeTask,
  createTask,
  getGate,
  listTasks,
  rebaseTask,
  rejectPlan,
  reopenTask,
  taskByCode,
} from "../core/tasks.ts";

function out(data: unknown): void {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
}

function fail(msg: string): never {
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
}

// tham số dạng --key value; --flag không có value; giá trị lặp lại gom thành mảng
export function parseArgs(argv: string[]): { positional: string[]; flags: Record<string, string[] | true> } {
  const positional: string[] = [];
  const flags: Record<string, string[] | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        const cur = flags[key];
        if (cur === true || cur === undefined) flags[key] = [next];
        else cur.push(next);
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function flagList(flags: Record<string, string[] | true>, key: string): string[] {
  const v = flags[key];
  if (v === undefined || v === true) return [];
  return v;
}

function flagValue(flags: Record<string, string[] | true>, key: string): string | undefined {
  const v = flags[key];
  if (v === undefined || v === true) return undefined;
  return v[v.length - 1];
}

const USAGE = `mindforge-personal CLI

documents:
  doc import <file.md> [--code CODE] [--type design|common] [--creator NAME]
  doc release <code> [<code>...]
  doc list [--status active|archived] [--type design|common]
  doc show <code> [--section ANCHOR] [--outline]

tasks:
  task new --intent TEXT [--code T-001] [--doc CODE]... [--screen CODE]...
           [--assignee NAME] [--due DATE] [--issue TEXT] [--gate assignee|reviewer]
           [--review-prefix URL] [--blocked-by T-000]...
  task list [--status open|in_progress|in_review|done]
  task show <code>
  task approve <code> <planId> [--note TEXT]
  task reject <code> <planId> [--note TEXT]
  task gate <code>
  task rebase <code>
  task done <code>
  task reopen <code>
  task block <code> --by <blockerCode>

findings:
  finding list [--status open|answered|rejected|closed] [--task CODE]
  finding answer <id> --answer TEXT
  finding reject <id> [--note TEXT]
`;

export function runCli(db: DatabaseSync, argv: string[]): void {
  const { positional, flags } = parseArgs(argv);
  const [group, action, ...rest] = positional;

  if (group === "doc") {
    if (action === "import") {
      const file = rest[0];
      if (!file) fail("doc import needs a file path");
      const doc = importDocument(db, file, {
        code: flagValue(flags, "code"),
        type: flagValue(flags, "type") as "design" | "common" | undefined,
        creator: flagValue(flags, "creator"),
      });
      out({ imported: true, code: doc.code, title: doc.title, type: doc.type });
      return;
    }
    if (action === "release") {
      if (!rest.length) fail("doc release needs at least one document code");
      for (const code of rest) out(releaseDocument(db, code));
      return;
    }
    if (action === "list") {
      const docs = listDocuments(db, {
        status: flagValue(flags, "status"),
        type: flagValue(flags, "type"),
      });
      out(
        docs.map((d) => ({
          code: d.code,
          title: d.title,
          type: d.type,
          status: d.status,
          sourcePath: d.source_path,
        })),
      );
      return;
    }
    if (action === "show") {
      const code = rest[0];
      if (!code) fail("doc show needs a document code");
      if (flags["outline"]) {
        out(mapDocument(db, code));
      } else {
        out(specDocument(db, code, { section: flagValue(flags, "section") }));
      }
      return;
    }
  }

  if (group === "task") {
    if (action === "new") {
      const intent = flagValue(flags, "intent");
      if (!intent) fail("task new needs --intent");
      const task = createTask(db, {
        code: flagValue(flags, "code"),
        intent,
        scopeDocuments: flagList(flags, "doc"),
        scopeScreens: flagList(flags, "screen"),
        assignee: flagValue(flags, "assignee"),
        due: flagValue(flags, "due"),
        issue: flagValue(flags, "issue"),
        gatePolicy: flagValue(flags, "gate") as "assignee" | "reviewer" | undefined,
        reviewUrlPrefix: flagValue(flags, "review-prefix"),
        blockedBy: flagList(flags, "blocked-by"),
      });
      out({ created: true, code: task.code, status: task.status });
      return;
    }
    if (action === "list") {
      out(listTasks(db, { status: flagValue(flags, "status") }));
      return;
    }
    if (action === "show") {
      const code = rest[0];
      if (!code) fail("task show needs a task code");
      const task = taskByCode(db, code);
      if (!task) fail(`task not found: ${code}`);
      out(task);
      return;
    }
    if (action === "approve" || action === "reject") {
      const [code, planIdRaw] = rest;
      const planId = Number(planIdRaw);
      if (!code || !Number.isInteger(planId)) fail(`task ${action} needs <code> <planId>`);
      const result =
        action === "approve"
          ? approvePlan(db, { taskCode: code, planId, note: flagValue(flags, "note"), decidedBy: "reviewer-cli" })
          : rejectPlan(db, { taskCode: code, planId, note: flagValue(flags, "note") });
      out(result);
      return;
    }
    if (action === "gate") {
      const code = rest[0];
      if (!code) fail("task gate needs a task code");
      out(getGate(db, code));
      return;
    }
    if (action === "rebase") {
      const code = rest[0];
      if (!code) fail("task rebase needs a task code");
      out(rebaseTask(db, code));
      return;
    }
    if (action === "done") {
      const code = rest[0];
      if (!code) fail("task done needs a task code");
      const task = completeTask(db, code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "reopen") {
      const code = rest[0];
      if (!code) fail("task reopen needs a task code");
      const task = reopenTask(db, code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "block") {
      const code = rest[0];
      const by = flagValue(flags, "by");
      if (!code || !by) fail("task block needs <code> --by <blockerCode>");
      addBlocker(db, code, by);
      out({ blocked: true, task: code, by });
      return;
    }
  }

  if (group === "finding") {
    if (action === "list") {
      const taskCode = flagValue(flags, "task");
      let taskId: string | undefined;
      if (taskCode) {
        const task = taskByCode(db, taskCode);
        if (!task) fail(`task not found: ${taskCode}`);
        taskId = task.id;
      }
      out(listFindings(db, { taskId, status: flagValue(flags, "status") }));
      return;
    }
    if (action === "answer") {
      const id = Number(rest[0]);
      const answer = flagValue(flags, "answer");
      if (!Number.isInteger(id) || !answer) fail("finding answer needs <id> --answer TEXT");
      out(answerFinding(db, id, answer));
      return;
    }
    if (action === "reject") {
      const id = Number(rest[0]);
      if (!Number.isInteger(id)) fail("finding reject needs <id>");
      out(rejectFinding(db, id, flagValue(flags, "note")));
      return;
    }
  }

  process.stderr.write(USAGE);
  process.exit(group ? 1 : 0);
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  try {
    runCli(openDb(), process.argv.slice(2));
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err));
  }
}

