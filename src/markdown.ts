// markdown.ts — parse markdown thành cây section theo heading ATX, sinh anchor và hash.
// Section = heading + nội dung trực tiếp của nó (không gồm section con).
import { createHash } from "node:crypto";

export interface Section {
  anchor: string;
  title: string;
  level: number;
  content: string; // nội dung trực tiếp, không gồm section con
  full: string; // heading + mọi nội dung tới hết section (gồm con)
  parentAnchor: string | null;
  size: number;
  hash: string;
}

export interface ParsedDoc {
  sections: Section[];
  imageCount: number;
}

function slugify(text: string): string {
  const s = text
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return s || "section";
}

function hashText(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

export function parseMarkdown(md: string): ParsedDoc {
  const lines = md.split(/\r?\n/);
  interface RawHeading {
    level: number;
    title: string;
    lineIndex: number;
  }
  const headings: RawHeading[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) headings.push({ level: m[1].length, title: m[2], lineIndex: i });
  }

  // Nội dung trước heading đầu tiên
  const sections: Section[] = [];
  const usedAnchors = new Map<string, number>();
  const anchorOf = (title: string): string => {
    const base = slugify(title);
    const n = usedAnchors.get(base) ?? 0;
    usedAnchors.set(base, n + 1);
    return n === 0 ? base : `${base}-${n + 1}`;
  };

  const firstHeading = headings[0]?.lineIndex ?? lines.length;
  const preamble = lines.slice(0, firstHeading).join("\n").trim();
  if (preamble) {
    sections.push({
      anchor: "_preamble",
      title: "(preamble)",
      level: 1,
      content: preamble,
      full: preamble,
      parentAnchor: null,
      size: preamble.length,
      hash: hashText(preamble),
    });
  }

  // Xác định khoảng dòng của từng heading
  interface Node {
    level: number;
    title: string;
    anchor: string;
    startLine: number;
    endLine: number; // exclusive — tới heading kế tiếp bất kể level
    fullEndLine: number; // exclusive — tới heading cùng/cao hơn level
    parentIdx: number | null;
  }
  const nodes: Node[] = [];
  const stack: Node[] = [];
  for (let h = 0; h < headings.length; h++) {
    const hd = headings[h];
    const nextLine = headings[h + 1]?.lineIndex ?? lines.length;
    while (stack.length && stack[stack.length - 1].level >= hd.level) {
      const done = stack.pop()!;
      done.fullEndLine = hd.lineIndex;
    }
    const node: Node = {
      level: hd.level,
      title: hd.title,
      anchor: anchorOf(hd.title),
      startLine: hd.lineIndex,
      endLine: nextLine,
      fullEndLine: nextLine,
      parentIdx: stack.length ? nodes.indexOf(stack[stack.length - 1]) : null,
    };
    nodes.push(node);
    stack.push(node);
  }
  // Node còn trong stack chạy tới cuối tài liệu
  while (stack.length) {
    stack.pop()!.fullEndLine = lines.length;
  }
  for (const node of nodes) {
    const ownLines = lines.slice(node.startLine + 1, node.endLine);
    // nội dung trực tiếp = các dòng trước heading con đầu tiên trong khoảng của node
    let directEnd = node.endLine;
    for (let i = node.startLine + 1; i < node.endLine; i++) {
      if (/^#{1,6}\s/.test(lines[i]) && !/^\s*(```|~~~)/.test(lines[i])) {
        directEnd = i;
        break;
      }
    }
    const content = lines.slice(node.startLine + 1, directEnd).join("\n").trim();
    const full = lines.slice(node.startLine, node.fullEndLine ?? node.endLine).join("\n").trim();
    void ownLines;
    sections.push({
      anchor: node.anchor,
      title: node.title,
      level: node.level,
      content,
      full,
      parentAnchor: node.parentIdx !== null ? nodes[node.parentIdx].anchor : null,
      size: full.length,
      hash: hashText(content + "\n" + node.title),
    });
  }

  const imageCount = (md.match(/!\[[^\]]*\]\(/g) ?? []).length + (md.match(/<img\s/gi) ?? []).length;
  return { sections, imageCount };
}

export function sectionHashList(sections: Section[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of sections) out[s.anchor] = s.hash;
  return out;
}
