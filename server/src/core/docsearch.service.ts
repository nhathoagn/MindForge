// docsearch.service.ts — full-text search trên các release (Postgres pg_trgm + ILIKE,
// hỗ trợ substring và tiếng Nhật) và phát hiện xung đột giữa các tài liệu đã release.
import { existsSync, readFileSync } from "node:fs";
import { Inject, Injectable } from "@nestjs/common";
import { DbService } from "./db.ts";
import { DocumentsService } from "./documents.service.ts";

interface FtsRow {
  document_id: string;
  anchor: string;
  document_code: string;
  section_title: string;
  content: string;
  score: number;
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

@Injectable()
export class DocSearchService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(DocumentsService) private readonly documents: DocumentsService,
  ) {}

  async search(input: {
    queries: string[];
    documentCodes?: string[];
    limit?: number;
    maxChars?: number;
  }) {
    const limit = Math.min(input.limit ?? 10, 30);
    const maxChars = Math.min(input.maxChars ?? 12000, 24000);

    const sections = new Map<
      string,
      {
        documentCode: string;
        documentId: string;
        anchor: string;
        sectionTitle: string;
        content: string;
        matchedBy: string[];
        bestScore: number;
      }
    >();
    const queryHitCount: Record<string, number> = {};

    for (const q of input.queries) {
      const args: unknown[] = [`%${escapeLike(q)}%`, q];
      let filter = "";
      if (input.documentCodes?.length) {
        args.push(input.documentCodes);
        filter = ` AND document_code = ANY($3)`;
      }
      // pg_trgm GIN index gia tốc ILIKE; xếp hạng theo độ tương tự trigram của title trước, content sau
      const hits = await this.db.all<FtsRow>(
        `SELECT document_id, anchor, document_code, section_title, content,
                GREATEST(similarity(section_title, $2), similarity(left(content, 4000), $2)) AS score
         FROM fts_sections
         WHERE content ILIKE $1${filter}
         ORDER BY score DESC
         LIMIT 50`,
        args,
      );
      queryHitCount[q] = hits.length;
      for (const h of hits) {
        const key = `${h.document_id}#${h.anchor}`;
        const cur = sections.get(key);
        if (cur) {
          if (!cur.matchedBy.includes(q)) cur.matchedBy.push(q);
          cur.bestScore = Math.max(cur.bestScore, h.score);
        } else {
          sections.set(key, {
            documentCode: h.document_code,
            documentId: h.document_id,
            anchor: h.anchor,
            sectionTitle: h.section_title,
            content: h.content,
            matchedBy: [q],
            bestScore: h.score,
          });
        }
      }
    }

    const ranked = [...sections.values()].sort((a, b) => b.bestScore - a.bestScore).slice(0, limit);
    const passages = [];
    let used = 0;
    for (const s of ranked) {
      const room = maxChars - used;
      if (room <= 0) break;
      const docRow = await this.db.one<{ title: string; type: string }>(
        `SELECT title, type FROM documents WHERE id = $1`,
        [s.documentId],
      );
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
    for (const doc of await this.documents.list({ status: "active" })) {
      if (await this.documents.latestRelease(doc.id)) continue;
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

  async findConflicts(input: { documentCode?: string; limit?: number; offset?: number } = {}) {
    const limit = input.limit ?? 20;
    const offset = input.offset ?? 0;
    const docs = input.documentCode
      ? [await this.documents.byCode(input.documentCode)].filter((d) => d !== null)
      : await this.documents.list({ status: "active" });
    const released: { code: string; title: string; version: number; content: string }[] = [];
    for (const d of docs) {
      const rel = await this.documents.latestRelease(d.id);
      if (rel) released.push({ code: d.code, title: d.title, version: rel.version, content: rel.content });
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
      for (const sentence of splitSentences(d.content)) {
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
      for (const row of parseTableRows(d.content)) {
        const arr = rowsByKey.get(row.key) ?? [];
        arr.push({ doc: d.code, version: d.version, row });
        rowsByKey.set(row.key, arr);
      }
    }
    const seenPair = new Set<string>();
    for (const occurs of rowsByKey.values()) {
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
}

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
