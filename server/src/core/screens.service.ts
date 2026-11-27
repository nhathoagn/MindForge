// screens.service.ts — màn hình, transition (khối B): CRUD, import CSV, liên kết tài liệu,
// system map theo module, và impact analysis BFS trên đồ thị transition.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Inject, Injectable } from "@nestjs/common";
import { DbService, nowIso } from "./db.ts";

export interface ScreenRow {
  id: string;
  code: string;
  name: string;
  type: "detail" | "list" | "report" | "input";
  module: string | null;
  description: string | null;
  status: "active" | "deprecated";
  parent_id: string | null;
  ui_link: string | null;
  ui_image_path: string | null;
  is_entry: boolean;
  created_at: Date;
  updated_at: Date;
}

interface TransitionRow {
  id: number;
  from_screen: string;
  to_screen: string;
  trigger: string | null;
  condition: string | null;
  kind: string | null;
  role: string;
}

@Injectable()
export class ScreensService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async byCode(code: string): Promise<ScreenRow | null> {
    return this.db.one<ScreenRow>(`SELECT * FROM screens WHERE code = $1`, [code]);
  }

  async list(input: { group?: string; type?: string; status?: string } = {}): Promise<ScreenRow[]> {
    const conds: string[] = [];
    const args: unknown[] = [];
    if (input.group) {
      args.push(input.group);
      conds.push(`module = $${args.length}`);
    }
    if (input.type) {
      args.push(input.type);
      conds.push(`type = $${args.length}`);
    }
    if (input.status) {
      args.push(input.status);
      conds.push(`status = $${args.length}`);
    }
    const where = conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
    return this.db.all<ScreenRow>(`SELECT * FROM screens${where} ORDER BY module, code`, args);
  }

  async upsert(input: {
    code: string;
    name: string;
    type?: string;
    module?: string;
    description?: string;
    status?: "active" | "deprecated";
    parentCode?: string | null;
    uiLink?: string;
    isEntry?: boolean;
  }): Promise<ScreenRow> {
    const existing = await this.byCode(input.code);
    const parentId = input.parentCode
      ? ((await this.byCode(input.parentCode))?.id ?? (() => {
          throw new Error(`parent screen not found: ${input.parentCode}`);
        })())
      : null;
    const now = nowIso();
    if (existing) {
      await this.db.query(
        `UPDATE screens SET name = $1, type = $2, module = $3, description = $4, status = $5, parent_id = $6, ui_link = $7, is_entry = $8, updated_at = $9 WHERE code = $10`,
        [
          input.name,
          input.type ?? existing.type,
          input.module ?? existing.module,
          input.description ?? existing.description,
          input.status ?? existing.status,
          parentId ?? existing.parent_id,
          input.uiLink ?? existing.ui_link,
          input.isEntry ?? existing.is_entry,
          now,
          input.code,
        ],
      );
    } else {
      await this.db.query(
        `INSERT INTO screens (id, code, name, type, module, description, status, parent_id, ui_link, is_entry, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
        [
          `scr-${input.code}`,
          input.code,
          input.name,
          input.type ?? "detail",
          input.module ?? null,
          input.description ?? null,
          input.status ?? "active",
          parentId,
          input.uiLink ?? null,
          input.isEntry ?? false,
          now,
        ],
      );
    }
    return (await this.byCode(input.code))!;
  }

  async deprecate(code: string): Promise<ScreenRow> {
    const scr = await this.byCode(code);
    if (!scr) throw new Error(`screen not found: ${code}`);
    await this.db.query(`UPDATE screens SET status = 'deprecated', updated_at = $1 WHERE code = $2`, [
      nowIso(),
      code,
    ]);
    return (await this.byCode(code))!;
  }

  // CSV import: header phải có code,name — các cột còn lại optional:
  // type,module,description,status,parent,ui_link,is_entry
  async importCsv(filePath: string): Promise<{ imported: number; skipped: number; errors: string[] }> {
    const abs = resolve(filePath);
    if (!existsSync(abs)) throw new Error(`file not found: ${abs}`);
    const lines = readFileSync(abs, "utf8").split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return { imported: 0, skipped: 0, errors: ["csv has no data rows"] };
    const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const col = (row: string[], name: string) => {
      const i = header.indexOf(name);
      return i >= 0 ? row[i]?.trim() : undefined;
    };
    if (!header.includes("code") || !header.includes("name")) {
      throw new Error("csv must have at least code,name columns");
    }
    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];
    for (let i = 1; i < lines.length; i++) {
      const row = parseCsvLine(lines[i]);
      const code = col(row, "code");
      const name = col(row, "name");
      if (!code || !name) {
        skipped++;
        errors.push(`line ${i + 1}: missing code or name`);
        continue;
      }
      try {
        await this.upsert({
          code,
          name,
          type: col(row, "type") || undefined,
          module: col(row, "module") || undefined,
          description: col(row, "description") || undefined,
          status: col(row, "status") === "deprecated" ? "deprecated" : "active",
          parentCode: col(row, "parent") || null,
          uiLink: col(row, "ui_link") || undefined,
          isEntry: col(row, "is_entry") === "1" || col(row, "is_entry") === "true",
        });
        imported++;
      } catch (err) {
        skipped++;
        errors.push(`line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return { imported, skipped, errors };
  }

  async map(code: string) {
    const scr = await this.byCode(code);
    if (!scr) throw new Error(`screen not found: ${code}`);
    const outgoing = await this.db.all<TransitionRow>(
      `SELECT * FROM transitions WHERE from_screen = $1 ORDER BY to_screen`,
      [code],
    );
    const incoming = await this.db.all<TransitionRow>(
      `SELECT * FROM transitions WHERE to_screen = $1 ORDER BY from_screen`,
      [code],
    );
    const subScreens = await this.db.all<ScreenRow>(
      `SELECT * FROM screens WHERE parent_id = $1 ORDER BY code`,
      [scr.id],
    );
    const docLinks = await this.db.all<{ document_code: string }>(
      `SELECT document_code FROM screen_documents WHERE screen_code = $1 ORDER BY document_code`,
      [code],
    );
    return {
      code: scr.code,
      name: scr.name,
      type: scr.type,
      module: scr.module,
      status: scr.status,
      uiLink: scr.ui_link,
      isEntry: scr.is_entry,
      outgoing,
      incoming,
      subScreens: subScreens.map((s) => s.code),
      documents: docLinks.map((d) => d.document_code),
    };
  }

  async spec(code: string) {
    const scr = await this.byCode(code);
    if (!scr) throw new Error(`screen not found: ${code}`);
    const docLinks = await this.db.all<{ document_code: string; title: string; release: number | null }>(
      `SELECT sd.document_code, d.title,
              (SELECT MAX(version) FROM releases r WHERE r.document_id = d.id) AS release
       FROM screen_documents sd JOIN documents d ON d.code = sd.document_code
       WHERE sd.screen_code = $1 ORDER BY sd.document_code`,
      [code],
    );
    const transitions = await this.db.all<TransitionRow>(
      `SELECT * FROM transitions WHERE from_screen = $1 OR to_screen = $1 ORDER BY from_screen, to_screen`,
      [code],
    );
    return {
      code: scr.code,
      name: scr.name,
      type: scr.type,
      module: scr.module,
      status: scr.status,
      description: scr.description,
      uiLink: scr.ui_link,
      documents: docLinks,
      transitions,
      note: "use spec_document for the detailed behavior of each linked document",
    };
  }

  async linkDocument(screenCode: string, documentCode: string): Promise<void> {
    const scr = await this.byCode(screenCode);
    if (!scr) throw new Error(`screen not found: ${screenCode}`);
    await this.db.query(
      `INSERT INTO screen_documents (screen_code, document_code) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [screenCode, documentCode],
    );
  }

  async unlinkDocument(screenCode: string, documentCode: string): Promise<void> {
    await this.db.query(`DELETE FROM screen_documents WHERE screen_code = $1 AND document_code = $2`, [
      screenCode,
      documentCode,
    ]);
  }

  async addTransition(input: {
    fromScreen: string;
    toScreen: string;
    trigger?: string;
    condition?: string;
    kind?: string;
    role?: "main" | "side";
  }): Promise<void> {
    if (!(await this.byCode(input.fromScreen))) throw new Error(`screen not found: ${input.fromScreen}`);
    if (!(await this.byCode(input.toScreen))) throw new Error(`screen not found: ${input.toScreen}`);
    await this.db.query(
      `INSERT INTO transitions (from_screen, to_screen, trigger, condition, kind, role)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (from_screen, to_screen, trigger) DO UPDATE
       SET condition = EXCLUDED.condition, kind = EXCLUDED.kind, role = EXCLUDED.role`,
      [
        input.fromScreen,
        input.toScreen,
        input.trigger ?? "",
        input.condition ?? null,
        input.kind ?? null,
        input.role ?? "main",
      ],
    );
  }

  // map_system: đồ thị toàn hệ thống nhóm theo module — nodes cho React Flow
  async mapSystem() {
    const screens = await this.list();
    const transitions = await this.db.all<TransitionRow>(`SELECT * FROM transitions`);
    const modules = new Map<string, { screens: ScreenRow[] }>();
    for (const s of screens) {
      const mod = s.module ?? "(no module)";
      if (!modules.has(mod)) modules.set(mod, { screens: [] });
      modules.get(mod)!.screens.push(s);
    }
    return {
      modules: [...modules.entries()].map(([name, m]) => ({
        name,
        screens: m.screens.map((s) => ({
          code: s.code,
          name: s.name,
          type: s.type,
          status: s.status,
          isEntry: s.is_entry,
        })),
      })),
      edges: transitions.map((t) => ({
        from: t.from_screen,
        to: t.to_screen,
        trigger: t.trigger,
        role: t.role,
      })),
      stats: {
        screens: screens.length,
        transitions: transitions.length,
        deprecated: screens.filter((s) => s.status === "deprecated").length,
      },
    };
  }

  // map_impact: BFS từ một màn qua các cạnh outgoing — ai bị ảnh hưởng nếu màn này đổi.
  // checkpoint: node entry có degree cao gấp 3 lần trung bình (điểm nghẽn nên kiểm tra tay).
  async mapImpact(code: string, opts: { maxDepth?: number } = {}) {
    const scr = await this.byCode(code);
    if (!scr) throw new Error(`screen not found: ${code}`);
    const maxDepth = Math.min(opts.maxDepth ?? 3, 5);
    const edges = await this.db.all<TransitionRow>(`SELECT * FROM transitions`);
    const outgoing = new Map<string, TransitionRow[]>();
    const degree = new Map<string, number>();
    for (const e of edges) {
      if (!outgoing.has(e.from_screen)) outgoing.set(e.from_screen, []);
      outgoing.get(e.from_screen)!.push(e);
      degree.set(e.from_screen, (degree.get(e.from_screen) ?? 0) + 1);
      degree.set(e.to_screen, (degree.get(e.to_screen) ?? 0) + 1);
    }
    const avgDegree = edges.length ? [...degree.values()].reduce((a, b) => a + b, 0) / degree.size : 1;

    const visited = new Map<string, { depth: number; via: string }>();
    const queue: { code: string; depth: number; via: string }[] = [{ code, depth: 0, via: "" }];
    while (queue.length) {
      const cur = queue.shift()!;
      if (cur.depth > maxDepth) continue;
      if (visited.has(cur.code) && visited.get(cur.code)!.depth <= cur.depth) continue;
      visited.set(cur.code, { depth: cur.depth, via: cur.via });
      for (const e of outgoing.get(cur.code) ?? []) {
        if (!visited.has(e.to_screen)) {
          queue.push({ code: e.to_screen, depth: cur.depth + 1, via: `${cur.code} -> ${e.to_screen}` });
        }
      }
    }
    visited.delete(code);
    const impacted = [...visited.entries()].map(([c, v]) => ({ code: c, depth: v.depth })).sort(
      (a, b) => a.depth - b.depth || a.code.localeCompare(b.code),
    );
    const checkpoints = impacted
      .filter((i) => (degree.get(i.code) ?? 0) > avgDegree * 3)
      .map((i) => i.code);
    return {
      root: code,
      maxDepth,
      impacted,
      checkpoints,
      stats: { impactedCount: impacted.length, avgDegree: Math.round(avgDegree * 100) / 100 },
    };
  }

  async images(code: string, opts: { image?: number } = {}) {
    const scr = await this.byCode(code);
    if (!scr) throw new Error(`screen not found: ${code}`);
    const refs: { index: number; caption: string; ref: string; path: string | null; exists: boolean }[] = [];
    if (scr.ui_link) {
      refs.push({ index: 1, caption: "ui link", ref: scr.ui_link, path: null, exists: true });
    }
    if (scr.ui_image_path) {
      refs.push({
        index: refs.length + 1,
        caption: "ui image",
        ref: scr.ui_image_path,
        path: scr.ui_image_path,
        exists: existsSync(scr.ui_image_path),
      });
    }
    if (opts.image !== undefined) {
      const img = refs.find((r) => r.index === opts.image);
      if (!img) throw new Error(`image ${opts.image} not found; screen has ${refs.length}`);
      let base64: string | null = null;
      if (img.path && img.exists) {
        base64 = readFileSync(img.path).toString("base64");
      }
      return { screenCode: code, ...img, base64, omitted: refs.length - 1 };
    }
    return { screenCode: code, images: refs, omitted: 0 };
  }
}

// CSV đơn giản: hỗ trợ dấu phẩy trong nháy kép
function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}
