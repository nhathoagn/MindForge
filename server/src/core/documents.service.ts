// documents.service.ts — kho tài liệu: import file .md, release snapshot theo version,
// đọc map/spec. Draft là file nguồn trên đĩa; release là snapshot bất biến trong PostgreSQL.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { parseMarkdown, sectionHashList, type ParsedDoc } from "./markdown.ts";
import { DbService, nowIso } from "./db.ts";
import { FindingsService } from "./findings.service.ts";

export interface DocumentRow {
  id: string;
  code: string;
  title: string;
  type: "design" | "common";
  status: "active" | "archived";
  creator: string | null;
  source_path: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ReleaseRow {
  id: number;
  document_id: string;
  version: number;
  content: string;
  sections_json: { anchor: string; title: string; level: number; size: number; hash: string }[];
  created_at: Date;
}

@Injectable()
export class DocumentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(FindingsService) private readonly findings: FindingsService,
  ) {}

  async byCode(code: string): Promise<DocumentRow | null> {
    return this.db.one<DocumentRow>(`SELECT * FROM documents WHERE code = $1`, [code]);
  }

  async latestRelease(documentId: string): Promise<ReleaseRow | null> {
    return this.db.one<ReleaseRow>(
      `SELECT * FROM releases WHERE document_id = $1 ORDER BY version DESC LIMIT 1`,
      [documentId],
    );
  }

  async releaseByVersion(documentId: string, version: number): Promise<ReleaseRow | null> {
    return this.db.one<ReleaseRow>(
      `SELECT * FROM releases WHERE document_id = $1 AND version = $2`,
      [documentId, version],
    );
  }

  async list(filter: { status?: string; type?: string } = {}): Promise<DocumentRow[]> {
    const conds: string[] = [];
    const args: unknown[] = [];
    if (filter.status) {
      args.push(filter.status);
      conds.push(`status = $${args.length}`);
    }
    if (filter.type) {
      args.push(filter.type);
      conds.push(`type = $${args.length}`);
    }
    const where = conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
    return this.db.all<DocumentRow>(`SELECT * FROM documents${where} ORDER BY code`, args);
  }

  private readDraft(doc: DocumentRow): string {
    if (!doc.source_path || !existsSync(doc.source_path)) {
      throw new Error(
        `draft source not found for ${doc.code}: ${doc.source_path ?? "(no source path)"}`,
      );
    }
    return readFileSync(doc.source_path, "utf8");
  }

  // Một tài liệu "cite" tài liệu khác khi nội dung release nhắc tới code của nó
  // như một từ riêng (không dính vào chữ/số khác).
  private async extractCites(content: string, excludeCode: string): Promise<string[]> {
    const rows = await this.db.all<{ code: string }>(
      `SELECT code FROM documents WHERE status = 'active' AND code != $1`,
      [excludeCode],
    );
    const out: string[] = [];
    for (const { code } of rows) {
      const re = new RegExp(
        `(?<![\\p{L}\\p{N}])${escapeRegExp(code)}(?![\\p{L}\\p{N}])`,
        "u",
      );
      if (re.test(content)) out.push(code);
    }
    return out.sort();
  }

  private async upsertFts(doc: DocumentRow, parsed: ParsedDoc): Promise<void> {
    await this.db.query(`DELETE FROM fts_sections WHERE document_id = $1`, [doc.id]);
    for (const s of parsed.sections) {
      await this.db.query(
        `INSERT INTO fts_sections (document_id, document_code, title, anchor, section_title, content)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [doc.id, doc.code, doc.title, s.anchor, s.title, s.full],
      );
    }
  }

  async import(
    filePath: string,
    opts: { code?: string; type?: "design" | "common"; creator?: string } = {},
  ): Promise<DocumentRow> {
    const abs = resolve(filePath);
    if (!existsSync(abs)) throw new Error(`file not found: ${abs}`);
    const content = readFileSync(abs, "utf8");
    const parsed = parseMarkdown(content);
    const firstH1 = parsed.sections.find((s) => s.anchor !== "_preamble" && s.level === 1);
    const stem = basename(abs).replace(/\.md$/i, "");
    const code = opts.code ?? stem;
    const title = firstH1?.title ?? stem;
    const now = nowIso();
    const existing = await this.byCode(code);
    if (existing) {
      await this.db.query(
        `UPDATE documents SET title = $1, type = $2, source_path = $3, updated_at = $4 WHERE id = $5`,
        [title, opts.type ?? existing.type, abs, now, existing.id],
      );
      return (await this.byCode(code))!;
    }
    await this.db.query(
      `INSERT INTO documents (id, code, title, type, status, creator, source_path, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $7)`,
      [randomUUID(), code, title, opts.type ?? "design", opts.creator ?? null, abs, now],
    );
    return (await this.byCode(code))!;
  }

  // draft đổi so với release mới nhất không: so hash từng section.
  // null khi chưa có release hoặc không đọc được draft.
  async draftEdited(doc: DocumentRow): Promise<boolean | null> {
    const rel = await this.latestRelease(doc.id);
    if (!rel) return null;
    let draft: string;
    try {
      draft = this.readDraft(doc);
    } catch {
      return null;
    }
    const draftHashes = sectionHashList(parseMarkdown(draft).sections);
    if (rel.sections_json.length !== Object.keys(draftHashes).length) return true;
    for (const s of rel.sections_json) {
      if (draftHashes[s.anchor] !== s.hash) return true;
    }
    return false;
  }

  async release(code: string): Promise<{
    documentCode: string;
    version: number;
    unchanged: boolean;
    changedAnchors: string[];
    closedFindings: number;
  }> {
    const doc = await this.byCode(code);
    if (!doc) throw new Error(`document not found: ${code}`);
    const draft = this.readDraft(doc);
    const parsed = parseMarkdown(draft);
    const prev = await this.latestRelease(doc.id);
    if (prev && prev.content === draft) {
      return {
        documentCode: code,
        version: prev.version,
        unchanged: true,
        changedAnchors: [],
        closedFindings: 0,
      };
    }
    const version = (prev?.version ?? 0) + 1;
    const sectionRows = parsed.sections.map((s) => ({
      anchor: s.anchor,
      title: s.title,
      level: s.level,
      size: s.size,
      hash: s.hash,
    }));
    await this.db.query(
      `INSERT INTO releases (document_id, version, content, sections_json, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [doc.id, version, draft, JSON.stringify(sectionRows), nowIso()],
    );
    await this.upsertFts(doc, parsed);

    const prevHashes: Record<string, string> = {};
    if (prev) {
      for (const s of prev.sections_json) prevHashes[s.anchor] = s.hash;
    }
    const changed = new Set<string>();
    for (const s of sectionRows) {
      if (prevHashes[s.anchor] !== s.hash) changed.add(s.anchor);
    }
    for (const anchor of Object.keys(prevHashes)) {
      if (!sectionRows.some((s) => s.anchor === anchor)) changed.add(anchor);
    }
    await this.db.query(`UPDATE documents SET updated_at = $1 WHERE id = $2`, [nowIso(), doc.id]);
    const changedAnchors = [...changed];
    const closedFindings = prev
      ? await this.findings.closeForRelease(doc.id, changedAnchors)
      : 0;
    return { documentCode: code, version, unchanged: false, changedAnchors, closedFindings };
  }

  async map(code: string) {
    const doc = await this.byCode(code);
    if (!doc) throw new Error(`document not found: ${code}`);
    const rel = await this.latestRelease(doc.id);
    if (!rel) {
      return {
        code: doc.code,
        title: doc.title,
        type: doc.type,
        released: false,
        note: "no release yet — import and release before agents can read it",
      };
    }
    const cites = await this.extractCites(rel.content, doc.code);
    const citedBy: string[] = [];
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(doc.code)}(?![\\p{L}\\p{N}])`, "u");
    for (const other of await this.list({ status: "active" })) {
      if (other.id === doc.id) continue;
      const orel = await this.latestRelease(other.id);
      if (!orel) continue;
      if (re.test(orel.content)) citedBy.push(other.code);
    }
    return {
      code: doc.code,
      title: doc.title,
      type: doc.type,
      released: true,
      release: rel.version,
      edited: (await this.draftEdited(doc)) === true,
      outline: rel.sections_json,
      cites,
      citedBy: citedBy.sort(),
    };
  }

  async spec(code: string, opts: { section?: string; maxChars?: number } = {}) {
    const doc = await this.byCode(code);
    if (!doc) throw new Error(`document not found: ${code}`);
    const rel = await this.latestRelease(doc.id);
    const edited = await this.draftEdited(doc);
    if (!rel) {
      return {
        code: doc.code,
        title: doc.title,
        type: doc.type,
        released: false,
        note: "document has no release; only metadata is available",
      };
    }
    const parsed = parseMarkdown(rel.content);
    const base = {
      code: doc.code,
      title: doc.title,
      type: doc.type,
      released: true,
      release: rel.version,
      changed: edited === true,
      imageCount: parsed.imageCount,
    };
    if (opts.section) {
      const sec = parsed.sections.find((s) => s.anchor === opts.section);
      if (!sec) {
        throw new Error(
          `section not found: ${opts.section}. available: ${parsed.sections.map((s) => s.anchor).join(", ")}`,
        );
      }
      return { ...base, section: sec.anchor, sectionTitle: sec.title, markdown: sec.full };
    }
    const maxChars = opts.maxChars ?? 24000;
    if (rel.content.length > maxChars) {
      return {
        ...base,
        tooLarge: true,
        outline: parsed.sections.map((s) => ({ anchor: s.anchor, title: s.title, size: s.size })),
        note: "content exceeds maxChars; fetch one section at a time with the section parameter",
      };
    }
    return { ...base, markdown: rel.content };
  }

  // document_images: liệt kê tham chiếu ảnh trong release, resolve path theo thư mục file nguồn.
  async images(code: string, opts: { section?: string; image?: number } = {}) {
    const doc = await this.byCode(code);
    if (!doc) throw new Error(`document not found: ${code}`);
    const rel = await this.latestRelease(doc.id);
    if (!rel) throw new Error(`document ${code} has no release`);
    const parsed = parseMarkdown(rel.content);
    let text = rel.content;
    if (opts.section) {
      const sec = parsed.sections.find((s) => s.anchor === opts.section);
      if (!sec) throw new Error(`section not found: ${opts.section}`);
      text = sec.full;
    }
    const baseDir = doc.source_path ? dirname(doc.source_path) : process.cwd();
    const images: { index: number; caption: string; ref: string; path: string | null; exists: boolean }[] = [];
    const re = /!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g;
    let m: RegExpExecArray | null;
    let idx = 1;
    while ((m = re.exec(text)) !== null) {
      const ref = m[2];
      const isUrl = /^https?:\/\//.test(ref);
      const p = isUrl ? null : resolve(baseDir, ref);
      images.push({ index: idx++, caption: m[1], ref, path: p, exists: p ? existsSync(p) : isUrl });
    }
    if (opts.image !== undefined) {
      const img = images.find((i) => i.index === opts.image);
      if (!img) throw new Error(`image ${opts.image} not found; document has ${images.length}`);
      let base64: string | null = null;
      if (img.path && img.exists) {
        base64 = readFileSync(img.path).toString("base64");
      }
      return { documentCode: code, ...img, base64, omitted: images.length - 1 };
    }
    return { documentCode: code, images, omitted: 0 };
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
