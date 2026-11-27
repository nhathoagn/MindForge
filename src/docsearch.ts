// docsearch.ts — full-text search trên các release (FTS5 trigram, hỗ trợ substring
// và tiếng Nhật) và phát hiện xung đột giữa các tài liệu đã release.
import { existsSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { documentByCode, latestRelease, listDocuments, type ReleaseRow } from "./documents.ts";

interface FtsHit {
  document_id: string;
  anchor: string;
  document_code: string;
  section_title: string;
  content: string;
  rank: number;
}

function ftsPhrase(query: string): string {
  // FTS5 trigram: phrase query match substring. Escape ngoặc kép trong query.
  return `"${query.replace(/"/g, '""')}"`;
}

export function searchDocuments(
  db: DatabaseSync,
  input: {
    queries: string[];
    documentCodes?: string[];
    limit?: number;
    maxChars?: number;
  },
) {
  const limit = Math.min(input.limit ?? 10, 30);
  const maxChars = Math.min(input.maxChars ?? 12000, 24000);
  const codeFilter = input.documentCodes?.length
    ? input.documentCodes.map(() => "?").join(",")
    : null;

  // section key → hit info; một section có thể khớp nhiều query
  const sections = new Map<
    string,
    {
      documentCode: string;
      documentId: string;
      anchor: string;
      sectionTitle: string;
      content: string;
      matchedBy: string[];
      bestRank: number;
    }
  >();
  const queryHitCount: Record<string, number> = {};
  const stmt = db.prepare(
    `SELECT document_id, anchor, document_code, section_title, content, rank
     FROM fts_index WHERE fts_index MATCH ?${codeFilter ? ` AND document_code IN (${codeFilter})` : ""}
     ORDER BY rank LIMIT 50`,
  );
  for (const q of input.queries) {
    let hits: FtsHit[] = [];
    try {
      hits = stmt.all(
        ftsPhrase(q),
        ...(codeFilter ? input.documentCodes! : []),
      ) as unknown as FtsHit[];
    } catch {
      hits = [];
    }
    queryHitCount[q] = hits.length;
    for (const h of hits) {
      const key = `${h.document_id}#${h.anchor}`;
      const cur = sections.get(key);
      if (cur) {
        if (!cur.matchedBy.includes(q)) cur.matchedBy.push(q);
        cur.bestRank = Math.min(cur.bestRank, h.rank);
      } else {
        sections.set(key, {
          documentCode: h.document_code,
          documentId: h.document_id,
          anchor: h.anchor,
          sectionTitle: h.section_title,
          content: h.content,
          matchedBy: [q],
          bestRank: h.rank,
        });
      }
    }
  }

  const ranked = [...sections.values()].sort((a, b) => a.bestRank - b.bestRank).slice(0, limit);
  const passages = [];
  let used = 0;
  for (const s of ranked) {
    const room = maxChars - used;
    if (room <= 0) break;
    const docRow = db.prepare(`SELECT title, type FROM documents WHERE id = ?`).get(s.documentId) as
      | { title: string; type: string }
      | undefined;
    const text = s.content.length <= room ? s.content : s.content.slice(0, room);
    used += text.length;
    passages.push({
      documentCode: s.documentCode,
      documentTitle: docRow?.title ?? null,
      type: docRow?.type ?? null,
      anchor: s.anchor,
      sectionTitle: s.sectionTitle,
      why: `matched: ${s.matchedBy.join("; ")}`,
      alsoIn: s.matchedBy.length > 1 ? s.matchedBy.slice(1) : [],
      text,
      truncated: s.content.length > room,
    });
  }

  // tài liệu active chưa release: quét draft trên đĩa xem có chứa query không
  const unreleased: { documentCode: string; title: string; matchedQueries: string[] }[] = [];
  for (const doc of listDocuments(db, { status: "active" })) {
    if (latestRelease(db, doc.id)) continue;
    if (input.documentCodes?.length && !input.documentCodes.includes(doc.code)) continue;
    if (!doc.source_path || !existsSync(doc.source_path)) continue;
    const draft = readFileSync(doc.source_path, "utf8");
    const matched = input.queries.filter((q) => draft.toLowerCase().includes(q.toLowerCase()));
    if (matched.length) {
      unreleased.push({ documentCode: doc.code, title: doc.title, matchedQueries: matched });
    }
  }

  const thin = input.queries.filter((q) => (queryHitCount[q] ?? 0) === 0);
  return {
    passages,
    coverage: {
      thin,
      meaningOnly: thin.length > 0,
      note:
        thin.length > 0
          ? "no released section matched these queries; the answer may only exist in unreleased drafts or in someone's head"
          : undefined,
    },
    unreleased,
  };
}

// --- find_document_conflicts ---

function normalizeSentence(s: string): string {
  return s.replace(/[\d０-９]+([.,:/-][\d０-９]+)*/g, "#").replace(/\s+/g, " ").trim();
}

function splitSentences(text: string): string[] {
  // bỏ bảng và code block; tách theo dấu câu kết thúc
  const lines = text.split(/\r?\n/);
  const prose: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^\s*\|/.test(line)) continue;
    prose.push(line);
  }
  return prose
    .join("\n")
    .split(/(?<=[.。!！?？])\s+|\n+/)
    .map((s) => s.replace(/^[-*>#\s]+/, "").trim())
    .filter((s) => s.length >= 12 && /[\d０-９]/.test(s));
}

interface TableRow {
  cells: string[];
  key: string; // dòng bảng với số đã chuẩn hoá
}

function parseTableRows(text: string): TableRow[] {
  const rows: TableRow[] = [];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^\s*\|(.+)\|\s*$/.exec(line);
    if (!m) continue;
    const cells = m[1].split("|").map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue; // dòng separator
    const key = cells.map((c) => normalizeSentence(c)).join("|");
    rows.push({ cells, key });
  }
  return rows.filter((r) => r.cells.some((c) => /[\d０-９]/.test(c)));
}

export function findDocumentConflicts(
  db: DatabaseSync,
  input: { documentCode?: string; limit?: number; offset?: number } = {},
) {
  const limit = input.limit ?? 20;
  const offset = input.offset ?? 0;
  const docs = input.documentCode
    ? [documentByCode(db, input.documentCode)].filter((d) => d !== null)
    : listDocuments(db, { status: "active" });
  const released: { code: string; title: string; version: number; rel: ReleaseRow }[] = [];
  for (const d of docs) {
    const rel = latestRelease(db, d.id);
    if (rel) released.push({ code: d.code, title: d.title, version: rel.version, rel });
  }

  const conflicts: object[] = [];

  // kind value: câu cùng chữ sau khi che số nhưng số gốc khác nhau
  interface SentenceOccur {
    doc: string;
    version: number;
    sentence: string;
    numbers: string;
  }
  const byNorm = new Map<string, SentenceOccur[]>();
  for (const d of released) {
    for (const sentence of splitSentences(d.rel.content)) {
      const norm = normalizeSentence(sentence);
      const nums = sentence.match(/[\d０-９]+([.,:/-][\d０-９]+)*/g)?.join(" ") ?? "";
      const arr = byNorm.get(norm) ?? [];
      arr.push({ doc: d.code, version: d.version, sentence, numbers: nums });
      byNorm.set(norm, arr);
    }
  }
  for (const occurs of byNorm.values()) {
    const distinctNumbers = new Set(occurs.map((o) => o.numbers));
    const distinctRaw = new Set(occurs.map((o) => o.sentence));
    if (distinctNumbers.size > 1 && distinctRaw.size > 1) {
      const byDoc = new Map<string, SentenceOccur>();
      for (const o of occurs) {
        const k = `${o.doc}|${o.numbers}`;
        if (!byDoc.has(k)) byDoc.set(k, o);
      }
      const uniq = [...byDoc.values()];
      conflicts.push({
        kind: "value",
        note: "same words, different numbers or dates",
        occurrences: uniq.map((o) => ({
          documentCode: o.doc,
          release: o.version,
          sentence: o.sentence,
        })),
        newer: uniq[uniq.length - 1]?.doc,
      });
    }
  }

  // kind table: hai dòng bảng cùng key (sau che số) nhưng lệch đúng một ô
  interface RowOccur {
    doc: string;
    version: number;
    row: TableRow;
  }
  const rowsByKey = new Map<string, RowOccur[]>();
  for (const d of released) {
    for (const row of parseTableRows(d.rel.content)) {
      const arr = rowsByKey.get(row.key) ?? [];
      arr.push({ doc: d.code, version: d.version, row });
      rowsByKey.set(row.key, arr);
    }
  }
  const seenPair = new Set<string>();
  for (const [key, occurs] of rowsByKey) {
    void key;
    for (let i = 0; i < occurs.length; i++) {
      for (let j = i + 1; j < occurs.length; j++) {
        const a = occurs[i];
        const b = occurs[j];
        if (a.doc === b.doc && a.version === b.version) continue;
        const len = Math.max(a.row.cells.length, b.row.cells.length);
        const diffs: number[] = [];
        for (let c = 0; c < len; c++) {
          if ((a.row.cells[c] ?? "") !== (b.row.cells[c] ?? "")) diffs.push(c);
        }
        if (diffs.length !== 1) continue;
        const pairKey = [a, b]
          .map((o) => `${o.doc}:${o.row.cells.join("|")}`)
          .sort()
          .join("~");
        if (seenPair.has(pairKey)) continue;
        seenPair.add(pairKey);
        conflicts.push({
          kind: "table",
          note: "table rows differ in exactly one cell",
          cellIndex: diffs[0],
          rows: [
            { documentCode: a.doc, release: a.version, cells: a.row.cells },
            { documentCode: b.doc, release: b.version, cells: b.row.cells },
          ],
          newer: b.doc,
        });
      }
    }
  }

  return {
    total: conflicts.length,
    offset,
    conflicts: conflicts.slice(offset, offset + limit),
  };
}

// spec_sections: helper cho start_work — outline + hash của một release cụ thể.
export function releaseOutline(db: DatabaseSync, releaseId: number) {
  const row = db.prepare(`SELECT * FROM releases WHERE id = ?`).get(releaseId) as
    | ReleaseRow
    | undefined;
  if (!row) return null;
  return {
    version: row.version,
    outline: JSON.parse(row.sections_json) as {
      anchor: string;
      title: string;
      level: number;
      size: number;
      hash: string;
    }[],
  };
}

