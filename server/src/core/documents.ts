// documents.ts — kho tài liệu: import file .md, release snapshot theo version,
// đọc map/spec. Draft là file nguồn trên đĩa; release là snapshot bất biến trong SQLite.
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { parseMarkdown, sectionHashList, type ParsedDoc } from "./markdown.ts";
import { nowIso } from "./db.ts";
import { closeFindingsForRelease } from "./findings.ts";

export interface DocumentRow {
  id: string;
  code: string;
  title: string;
  type: "design" | "common";
  status: "active" | "archived";
  creator: string | null;
  source_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReleaseRow {
  id: number;
  document_id: string;
  version: number;
  content: string;
  sections_json: string;
  created_at: string;
}

export function documentByCode(db: DatabaseSync, code: string): DocumentRow | null {
  const row = db.prepare(`SELECT * FROM documents WHERE code = ?`).get(code) as
    | DocumentRow
    | undefined;
  return row ?? null;
}

export function latestRelease(db: DatabaseSync, documentId: string): ReleaseRow | null {
  const row = db
    .prepare(`SELECT * FROM releases WHERE document_id = ? ORDER BY version DESC LIMIT 1`)
    .get(documentId) as ReleaseRow | undefined;
  return row ?? null;
}

export function releaseByVersion(
  db: DatabaseSync,
  documentId: string,
  version: number,
): ReleaseRow | null {
  const row = db
    .prepare(`SELECT * FROM releases WHERE document_id = ? AND version = ?`)
    .get(documentId, version) as ReleaseRow | undefined;
  return row ?? null;
}

export function listDocuments(
  db: DatabaseSync,
  filter: { status?: string; type?: string } = {},
): DocumentRow[] {
  const conds: string[] = [];
  const args: string[] = [];
  if (filter.status) {
    conds.push("status = ?");
    args.push(filter.status);
  }
  if (filter.type) {
    conds.push("type = ?");
    args.push(filter.type);
  }
  const where = conds.length ? ` WHERE ${conds.join(" AND ")}` : "";
  // rows khớp cột SELECT của bảng documents; node:sqlite chỉ trả Record generic
  return db.prepare(`SELECT * FROM documents${where} ORDER BY code`).all(...args) as unknown as DocumentRow[];
}

function readDraft(doc: DocumentRow): string {
  if (!doc.source_path || !existsSync(doc.source_path)) {
    throw new Error(
      `draft source not found for ${doc.code}: ${doc.source_path ?? "(no source path)"}`,
    );
  }
  return readFileSync(doc.source_path, "utf8");
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Một tài liệu "cite" tài liệu khác khi nội dung release nhắc tới code của nó
// như một từ riêng (không dính vào chữ/số khác).
export function extractCites(db: DatabaseSync, content: string, excludeCode: string): string[] {
  const rows = db
    .prepare(`SELECT code FROM documents WHERE status = 'active' AND code != ?`)
    .all(excludeCode) as { code: string }[];
  const out: string[] = [];
  for (const { code } of rows) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(code)}(?![\\p{L}\\p{N}])`, "u");
    if (re.test(content)) out.push(code);
  }
  return out.sort();
}

function upsertFts(db: DatabaseSync, doc: DocumentRow, parsed: ParsedDoc): void {
  db.prepare(`DELETE FROM fts_sections WHERE document_id = ?`).run(doc.id);
  db.prepare(`DELETE FROM fts_index WHERE document_id = ?`).run(doc.id);
  const insSec = db.prepare(
    `INSERT INTO fts_sections (document_id, document_code, title, anchor, section_title, content)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insFts = db.prepare(
    `INSERT INTO fts_index (document_id, anchor, document_code, section_title, content)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const s of parsed.sections) {
    insSec.run(doc.id, doc.code, doc.title, s.anchor, s.title, s.full);
    insFts.run(doc.id, s.anchor, doc.code, s.title, s.full);
  }
}

export function importDocument(
  db: DatabaseSync,
  filePath: string,
  opts: { code?: string; type?: "design" | "common"; creator?: string } = {},
): DocumentRow {
  const abs = resolve(filePath);
  if (!existsSync(abs)) throw new Error(`file not found: ${abs}`);
  const content = readFileSync(abs, "utf8");
  const parsed = parseMarkdown(content);
  const firstH1 = parsed.sections.find((s) => s.anchor !== "_preamble" && s.level === 1);
  const stem = basename(abs).replace(/\.md$/i, "");
  const code = opts.code ?? stem;
  const title = firstH1?.title ?? stem;
  const now = nowIso();
  const existing = documentByCode(db, code);
  if (existing) {
    db.prepare(
      `UPDATE documents SET title = ?, type = ?, source_path = ?, updated_at = ? WHERE id = ?`,
    ).run(title, opts.type ?? existing.type, abs, now, existing.id);
    return documentByCode(db, code)!;
  }
  const id = randomUUID();
  db.prepare(
    `INSERT INTO documents (id, code, title, type, status, creator, source_path, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
  ).run(id, code, title, opts.type ?? "design", opts.creator ?? null, abs, now, now);
  return documentByCode(db, code)!;
}

// draft đổi so với release mới nhất không: so hash từng section.
// Trả về null khi chưa có release hoặc không đọc được draft.
export function draftEdited(db: DatabaseSync, doc: DocumentRow): boolean | null {
  const rel = latestRelease(db, doc.id);
  if (!rel) return null;
  let draft: string;
  try {
    draft = readDraft(doc);
  } catch {
    return null;
  }
  const draftHashes = sectionHashList(parseMarkdown(draft).sections);
  const relHashes = JSON.parse(rel.sections_json) as { anchor: string; hash: string }[];
  if (relHashes.length !== Object.keys(draftHashes).length) return true;
  for (const s of relHashes) {
    if (draftHashes[s.anchor] !== s.hash) return true;
  }
  return false;
}

export function releaseDocument(
  db: DatabaseSync,
  code: string,
): {
  documentCode: string;
  version: number;
  unchanged: boolean;
  changedAnchors: string[];
  closedFindings: number;
} {
  const doc = documentByCode(db, code);
  if (!doc) throw new Error(`document not found: ${code}`);
  const draft = readDraft(doc);
  const parsed = parseMarkdown(draft);
  const prev = latestRelease(db, doc.id);
  if (prev && prev.content === draft) {
    return { documentCode: code, version: prev.version, unchanged: true, changedAnchors: [], closedFindings: 0 };
  }
  const version = (prev?.version ?? 0) + 1;
  const sectionRows = parsed.sections.map((s) => ({
    anchor: s.anchor,
    title: s.title,
    level: s.level,
    size: s.size,
    hash: s.hash,
  }));
  db.prepare(
    `INSERT INTO releases (document_id, version, content, sections_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(doc.id, version, draft, JSON.stringify(sectionRows), nowIso());
  upsertFts(db, doc, parsed);

  const prevHashes: Record<string, string> = {};
  if (prev) {
    for (const s of JSON.parse(prev.sections_json) as { anchor: string; hash: string }[]) {
      prevHashes[s.anchor] = s.hash;
    }
  }
  const changed = new Set<string>();
  for (const s of sectionRows) {
    if (prevHashes[s.anchor] !== s.hash) changed.add(s.anchor);
  }
  for (const anchor of Object.keys(prevHashes)) {
    if (!sectionRows.some((s) => s.anchor === anchor)) changed.add(anchor);
  }
  db.prepare(`UPDATE documents SET updated_at = ? WHERE id = ?`).run(nowIso(), doc.id);
  const changedAnchors = [...changed];
  const closedFindings = prev ? closeFindingsForRelease(db, doc.id, changedAnchors) : 0;
  return { documentCode: code, version, unchanged: false, changedAnchors, closedFindings };
}

export function mapDocument(db: DatabaseSync, code: string) {
  const doc = documentByCode(db, code);
  if (!doc) throw new Error(`document not found: ${code}`);
  const rel = latestRelease(db, doc.id);
  if (!rel) {
    return {
      code: doc.code,
      title: doc.title,
      type: doc.type,
      released: false,
      note: "no release yet — import and release before agents can read it",
    };
  }
  const sections = JSON.parse(rel.sections_json) as {
    anchor: string;
    title: string;
    level: number;
    size: number;
    hash: string;
  }[];
  const cites = extractCites(db, rel.content, doc.code);
  const citedBy: string[] = [];
  for (const other of listDocuments(db, { status: "active" })) {
    if (other.id === doc.id) continue;
    const orel = latestRelease(db, other.id);
    if (!orel) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(doc.code)}(?![\\p{L}\\p{N}])`, "u");
    if (re.test(orel.content)) citedBy.push(other.code);
  }
  return {
    code: doc.code,
    title: doc.title,
    type: doc.type,
    released: true,
    release: rel.version,
    edited: draftEdited(db, doc) === true,
    outline: sections,
    cites,
    citedBy: citedBy.sort(),
  };
}

export function specDocument(
  db: DatabaseSync,
  code: string,
  opts: { section?: string; maxChars?: number } = {},
) {
  const doc = documentByCode(db, code);
  if (!doc) throw new Error(`document not found: ${code}`);
  const rel = latestRelease(db, doc.id);
  const edited = draftEdited(db, doc);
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
// Trả base64 chỉ khi chọn đúng một ảnh (tham số image).
export function documentImages(
  db: DatabaseSync,
  code: string,
  opts: { section?: string; image?: number } = {},
) {
  const doc = documentByCode(db, code);
  if (!doc) throw new Error(`document not found: ${code}`);
  const rel = latestRelease(db, doc.id);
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
