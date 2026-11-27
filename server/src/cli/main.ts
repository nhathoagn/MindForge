// cli/main.ts — lối vào cho BA và người duyệt. Agent dùng MCP; người dùng dùng CLI này.
// Chạy: npx tsx src/cli/main.ts <lệnh> [tham số]. Database: MF_DATABASE_URL.
import "reflect-metadata";
import { createCore, type Core } from "../core/bootstrap.ts";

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

screens:
  screen new --code CODE --name NAME [--type detail|list|report|input]
             [--module NAME] [--description TEXT] [--parent CODE] [--ui-link URL] [--entry]
  screen import <file.csv>
  screen list [--group MODULE] [--type TYPE] [--status active|deprecated]
  screen show <code>
  screen deprecate <code>
  screen link <code> --doc CODE
  screen unlink <code> --doc CODE
  screen transition <from> <to> [--trigger TEXT] [--condition TEXT] [--kind KIND] [--role main|side]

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

export async function runCli(core: Core, argv: string[]): Promise<void> {
  const { positional, flags } = parseArgs(argv);
  const [group, action, ...rest] = positional;

  if (group === "doc") {
    if (action === "import") {
      const file = rest[0];
      if (!file) fail("doc import needs a file path");
      const doc = await core.documents.import(file, {
        code: flagValue(flags, "code"),
        type: flagValue(flags, "type") as "design" | "common" | undefined,
        creator: flagValue(flags, "creator"),
      });
      out({ imported: true, code: doc.code, title: doc.title, type: doc.type });
      return;
    }
    if (action === "release") {
      if (!rest.length) fail("doc release needs at least one document code");
      for (const code of rest) out(await core.documents.release(code));
      return;
    }
    if (action === "list") {
      const docs = await core.documents.list({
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
        out(await core.documents.map(code));
      } else {
        out(await core.documents.spec(code, { section: flagValue(flags, "section") }));
      }
      return;
    }
  }

  if (group === "screen") {
    if (action === "new") {
      const code = flagValue(flags, "code");
      const name = flagValue(flags, "name");
      if (!code || !name) fail("screen new needs --code and --name");
      const scr = await core.screens.upsert({
        code,
        name,
        type: flagValue(flags, "type"),
        module: flagValue(flags, "module"),
        description: flagValue(flags, "description"),
        parentCode: flagValue(flags, "parent") ?? null,
        uiLink: flagValue(flags, "ui-link"),
        isEntry: flags["entry"] === true,
      });
      out({ created: true, code: scr.code, name: scr.name });
      return;
    }
    if (action === "import") {
      const file = rest[0];
      if (!file) fail("screen import needs a csv file path");
      out(await core.screens.importCsv(file));
      return;
    }
    if (action === "list") {
      const rows = await core.screens.list({
        group: flagValue(flags, "group"),
        type: flagValue(flags, "type"),
        status: flagValue(flags, "status"),
      });
      out(
        rows.map((s) => ({
          code: s.code,
          name: s.name,
          type: s.type,
          module: s.module,
          status: s.status,
        })),
      );
      return;
    }
    if (action === "show") {
      const code = rest[0];
      if (!code) fail("screen show needs a screen code");
      out(await core.screens.spec(code));
      return;
    }
    if (action === "deprecate") {
      const code = rest[0];
      if (!code) fail("screen deprecate needs a screen code");
      out(await core.screens.deprecate(code));
      return;
    }
    if (action === "link" || action === "unlink") {
      const code = rest[0];
      const doc = flagValue(flags, "doc");
      if (!code || !doc) fail(`screen ${action} needs <code> --doc CODE`);
      if (action === "link") await core.screens.linkDocument(code, doc);
      else await core.screens.unlinkDocument(code, doc);
      out({ [action === "link" ? "linked" : "unlinked"]: true, screen: code, document: doc });
      return;
    }
    if (action === "transition") {
      const [from, to] = rest;
      if (!from || !to) fail("screen transition needs <from> <to>");
      await core.screens.addTransition({
        fromScreen: from,
        toScreen: to,
        trigger: flagValue(flags, "trigger"),
        condition: flagValue(flags, "condition"),
        kind: flagValue(flags, "kind"),
        role: flagValue(flags, "role") as "main" | "side" | undefined,
      });
      out({ added: true, from, to });
      return;
    }
  }

  if (group === "task") {
    if (action === "new") {
      const intent = flagValue(flags, "intent");
      if (!intent) fail("task new needs --intent");
      const task = await core.tasks.create({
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
      out(await core.tasks.list({ status: flagValue(flags, "status") }));
      return;
    }
    if (action === "show") {
      const code = rest[0];
      if (!code) fail("task show needs a task code");
      out(await core.tasks.get(code));
      return;
    }
    if (action === "approve" || action === "reject") {
      const [code, planIdRaw] = rest;
      const planId = Number(planIdRaw);
      if (!code || !Number.isInteger(planId)) fail(`task ${action} needs <code> <planId>`);
      const result =
        action === "approve"
          ? await core.tasks.approvePlan({
              taskCode: code,
              planId,
              note: flagValue(flags, "note"),
              decidedBy: "reviewer-cli",
            })
          : await core.tasks.rejectPlan({ taskCode: code, planId, note: flagValue(flags, "note") });
      out(result);
      return;
    }
    if (action === "gate") {
      const code = rest[0];
      if (!code) fail("task gate needs a task code");
      out(await core.tasks.gate(code));
      return;
    }
    if (action === "rebase") {
      const code = rest[0];
      if (!code) fail("task rebase needs a task code");
      out(await core.tasks.rebase(code));
      return;
    }
    if (action === "done") {
      const code = rest[0];
      if (!code) fail("task done needs a task code");
      const task = await core.tasks.complete(code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "reopen") {
      const code = rest[0];
      if (!code) fail("task reopen needs a task code");
      const task = await core.tasks.reopen(code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "block") {
      const code = rest[0];
      const by = flagValue(flags, "by");
      if (!code || !by) fail("task block needs <code> --by <blockerCode>");
      await core.tasks.addBlocker(code, by);
      out({ blocked: true, task: code, by });
      return;
    }
  }

  if (group === "finding") {
    if (action === "list") {
      const taskCode = flagValue(flags, "task");
      let taskId: string | undefined;
      if (taskCode) {
        const task = await core.tasks.byCode(taskCode);
        if (!task) fail(`task not found: ${taskCode}`);
        taskId = task.id;
      }
      out(await core.findings.list({ taskId, status: flagValue(flags, "status") }));
      return;
    }
    if (action === "answer") {
      const id = Number(rest[0]);
      const answer = flagValue(flags, "answer");
      if (!Number.isInteger(id) || !answer) fail("finding answer needs <id> --answer TEXT");
      out(await core.findings.answer(id, answer));
      return;
    }
    if (action === "reject") {
      const id = Number(rest[0]);
      if (!Number.isInteger(id)) fail("finding reject needs <id>");
      out(await core.findings.reject(id, flagValue(flags, "note")));
      return;
    }
  }

  process.stderr.write(USAGE);
  process.exit(group ? 1 : 0);
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  (async () => {
    const { app, core } = await createCore();
    try {
      await runCli(core, process.argv.slice(2));
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    } finally {
      await app.close();
    }
  })();
}
