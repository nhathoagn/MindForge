// cli/main.ts — lối vào cho BA, người duyệt và quản trị. Agent dùng MCP; người dùng dùng CLI này.
// Chạy: npx tsx src/cli/main.ts [--token TOKEN | --as EMAIL] <lệnh> [tham số]. Database: MF_DATABASE_URL.
import "reflect-metadata";
import { createCore, type Core } from "../core/bootstrap.ts";
import { assertPermission, hasPermission, isRole, type Role } from "../core/rbac.ts";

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

global flags:
  --token TOKEN   authenticate as the token owner (enforces RBAC)
  --as EMAIL      run as an active user by email (enforces RBAC)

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

users & tokens:
  user register --email EMAIL --name NAME --password PASS [--role admin|ba|reviewer|dev|viewer]
  user list
  user role <email> <admin|ba|reviewer|dev|viewer>
  user activate <email>
  user deactivate <email>
  token create --name NAME [--email EMAIL]
  token list [--email EMAIL]
  token revoke <tokenId> [--email EMAIL]
`;

interface CliActor {
  id?: string;
  email: string;
  role: Role;
}

export async function runCli(core: Core, argv: string[]): Promise<void> {
  const { positional, flags } = parseArgs(argv);
  const [group, action, ...rest] = positional;

  if (!group || group === "help") {
    process.stderr.write(USAGE);
    process.exit(0);
  }

  let actor: CliActor = { email: "local-cli", role: "admin" };
  const tokenFlag = flagValue(flags, "token");
  const asFlag = flagValue(flags, "as");
  if (tokenFlag) {
    const user = await core.auth.authenticateToken(tokenFlag);
    if (!user) fail("invalid or expired --token");
    actor = { id: user.id, email: user.email, role: user.role };
  } else if (asFlag) {
    const user = await core.auth.byEmail(asFlag);
    if (!user) fail(`user not found: ${asFlag}`);
    if (!user.isActive) fail(`account is deactivated: ${asFlag}`);
    actor = { id: user.id, email: user.email, role: user.role };
  }

  if (group === "doc") {
    if (action === "import") {
      assertPermission(actor, "doc:write", "doc import");
      const file = rest[0];
      if (!file) fail("doc import needs a file path");
      const doc = await core.documents.import(file, {
        code: flagValue(flags, "code"),
        type: flagValue(flags, "type") as "design" | "common" | undefined,
        creator: flagValue(flags, "creator") ?? actor.email,
      });
      out({ imported: true, code: doc.code, title: doc.title, type: doc.type });
      return;
    }
    if (action === "release") {
      assertPermission(actor, "doc:write", "doc release");
      if (!rest.length) fail("doc release needs at least one document code");
      for (const code of rest) out(await core.documents.release(code));
      return;
    }
    if (action === "list") {
      assertPermission(actor, "read", "doc list");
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
      assertPermission(actor, "read", "doc show");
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
      assertPermission(actor, "screen:write", "screen new");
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
      assertPermission(actor, "screen:write", "screen import");
      const file = rest[0];
      if (!file) fail("screen import needs a csv file path");
      out(await core.screens.importCsv(file));
      return;
    }
    if (action === "list") {
      assertPermission(actor, "read", "screen list");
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
      assertPermission(actor, "read", "screen show");
      const code = rest[0];
      if (!code) fail("screen show needs a screen code");
      out(await core.screens.spec(code));
      return;
    }
    if (action === "deprecate") {
      assertPermission(actor, "screen:write", "screen deprecate");
      const code = rest[0];
      if (!code) fail("screen deprecate needs a screen code");
      out(await core.screens.deprecate(code));
      return;
    }
    if (action === "link" || action === "unlink") {
      assertPermission(actor, "screen:write", `screen ${action}`);
      const code = rest[0];
      const doc = flagValue(flags, "doc");
      if (!code || !doc) fail(`screen ${action} needs <code> --doc CODE`);
      if (action === "link") await core.screens.linkDocument(code, doc);
      else await core.screens.unlinkDocument(code, doc);
      out({ [action === "link" ? "linked" : "unlinked"]: true, screen: code, document: doc });
      return;
    }
    if (action === "transition") {
      assertPermission(actor, "screen:write", "screen transition");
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
      assertPermission(actor, "task:create", "task new");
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
      assertPermission(actor, "read", "task list");
      out(await core.tasks.list({ status: flagValue(flags, "status") }));
      return;
    }
    if (action === "show") {
      assertPermission(actor, "read", "task show");
      const code = rest[0];
      if (!code) fail("task show needs a task code");
      out(await core.tasks.get(code));
      return;
    }
    if (action === "approve" || action === "reject") {
      const [code, planIdRaw] = rest;
      const planId = Number(planIdRaw);
      if (!code || !Number.isInteger(planId)) fail(`task ${action} needs <code> <planId>`);
      if (action === "approve") {
        const task = await core.tasks.byCode(code);
        if (!task) fail(`task not found: ${code}`);
        const allowed =
          hasPermission(actor.role, "task:review") ||
          (hasPermission(actor.role, "task:work") && task.gate_policy === "assignee");
        if (!allowed) assertPermission(actor, "task:review", "task approve");
        const decidedBy = tokenFlag || asFlag ? actor.email : "reviewer-cli";
        out(
          await core.tasks.approvePlan({
            taskCode: code,
            planId,
            note: flagValue(flags, "note"),
            decidedBy,
          }),
        );
      } else {
        assertPermission(actor, "task:review", "task reject");
        out(await core.tasks.rejectPlan({ taskCode: code, planId, note: flagValue(flags, "note") }));
      }
      return;
    }
    if (action === "gate") {
      assertPermission(actor, "read", "task gate");
      const code = rest[0];
      if (!code) fail("task gate needs a task code");
      out(await core.tasks.gate(code));
      return;
    }
    if (action === "rebase") {
      assertPermission(actor, "task:rebase", "task rebase");
      const code = rest[0];
      if (!code) fail("task rebase needs a task code");
      out(await core.tasks.rebase(code));
      return;
    }
    if (action === "done") {
      assertPermission(actor, "task:review", "task done");
      const code = rest[0];
      if (!code) fail("task done needs a task code");
      const task = await core.tasks.complete(code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "reopen") {
      assertPermission(actor, "task:review", "task reopen");
      const code = rest[0];
      if (!code) fail("task reopen needs a task code");
      const task = await core.tasks.reopen(code);
      out({ code: task.code, status: task.status });
      return;
    }
    if (action === "block") {
      assertPermission(actor, "task:create", "task block");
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
      assertPermission(actor, "read", "finding list");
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
      assertPermission(actor, "finding:decide", "finding answer");
      const id = Number(rest[0]);
      const answer = flagValue(flags, "answer");
      if (!Number.isInteger(id) || !answer) fail("finding answer needs <id> --answer TEXT");
      out(await core.findings.answer(id, answer));
      return;
    }
    if (action === "reject") {
      assertPermission(actor, "finding:decide", "finding reject");
      const id = Number(rest[0]);
      if (!Number.isInteger(id)) fail("finding reject needs <id>");
      out(await core.findings.reject(id, flagValue(flags, "note")));
      return;
    }
  }

  if (group === "user") {
    if (action === "register") {
      const email = flagValue(flags, "email");
      const name = flagValue(flags, "name");
      const password = flagValue(flags, "password");
      const role = flagValue(flags, "role");
      if (!email || !name || !password) {
        fail("user register needs --email, --name and --password");
      }
      if (role) {
        assertPermission(actor, "user:manage", "user register --role");
        if (!isRole(role)) fail(`invalid role: ${role}`);
        const user = await core.auth.createUser({ email, name, password, role });
        out({ created: true, user });
        return;
      }
      const res = await core.auth.register({ email, name, password });
      out({ registered: true, user: res.user, token: res.token, expiresAt: res.expiresAt });
      return;
    }
    if (action === "list") {
      assertPermission(actor, "user:manage", "user list");
      out(await core.auth.listUsers());
      return;
    }
    if (action === "role") {
      assertPermission(actor, "user:manage", "user role");
      const [email, role] = rest;
      if (!email || !role) fail("user role needs <email> <role>");
      if (!isRole(role)) fail(`invalid role: ${role}`);
      const target = await core.auth.byEmail(email);
      if (!target) fail(`user not found: ${email}`);
      out(await core.auth.updateUserRole(target.id, role));
      return;
    }
    if (action === "activate" || action === "deactivate") {
      assertPermission(actor, "user:manage", `user ${action}`);
      const email = rest[0];
      if (!email) fail(`user ${action} needs <email>`);
      const target = await core.auth.byEmail(email);
      if (!target) fail(`user not found: ${email}`);
      out(await core.auth.updateUserStatus(target.id, action === "activate"));
      return;
    }
  }

  if (group === "token") {
    const resolveTargetUser = async () => {
      const emailFlag = flagValue(flags, "email");
      const target = emailFlag
        ? await core.auth.byEmail(emailFlag)
        : actor.id
          ? await core.auth.byId(actor.id)
          : null;
      if (!target) {
        fail(emailFlag ? `user not found: ${emailFlag}` : "token command needs --email EMAIL or --token/--as");
      }
      if (!actor.id || target.id !== actor.id) {
        assertPermission(actor, "user:manage", `token ${action ?? ""}`);
      }
      return target;
    };

    if (action === "create") {
      const name = flagValue(flags, "name");
      if (!name) fail("token create needs --name NAME");
      const target = await resolveTargetUser();
      out(await core.auth.createApiToken(target.id, name));
      return;
    }
    if (action === "list") {
      const target = await resolveTargetUser();
      out(await core.auth.listApiTokens(target.id));
      return;
    }
    if (action === "revoke") {
      const tokenId = rest[0];
      if (!tokenId) fail("token revoke needs <tokenId>");
      const target = await resolveTargetUser();
      out(
        await core.auth.revokeApiToken(
          actor.id ?? target.id,
          tokenId,
          hasPermission(actor.role, "user:manage"),
        ),
      );
      return;
    }
  }

  process.stderr.write(USAGE);
  process.exit(1);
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
