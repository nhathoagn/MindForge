// markdown.ts — render markdown spec thành HTML tối giản phía server.
// Đủ cho spec nội bộ: heading, bold/italic/code, list, table, link, code block.
// Không render HTML thô trong source — chống injection bằng cách escape trước.

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inline(text: string): string {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
  );
  return out;
}

export function renderMarkdown(md: string): string {
  const lines = md.split(/\r?\n/);
  const html: string[] = [];
  let inFence = false;
  let fenceBuf: string[] = [];
  let inList = false;
  let tableBuf: string[][] = [];

  const closeList = () => {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  };
  const closeTable = () => {
    if (tableBuf.length === 0) return;
    const [head, ...rows] = tableBuf;
    html.push("<table><thead><tr>");
    for (const cell of head) html.push(`<th>${inline(cell)}</th>`);
    html.push("</tr></thead><tbody>");
    for (const row of rows) {
      html.push("<tr>");
      for (const cell of row) html.push(`<td>${inline(cell)}</td>`);
      html.push("</tr>");
    }
    html.push("</tbody></table>");
    tableBuf = [];
  };

  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (inFence) {
        html.push(`<pre>${escapeHtml(fenceBuf.join("\n"))}</pre>`);
        fenceBuf = [];
        inFence = false;
      } else {
        closeList();
        closeTable();
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(line);
      continue;
    }

    const tableMatch = /^\s*\|(.+)\|\s*$/.exec(line);
    if (tableMatch) {
      const cells = tableMatch[1].split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
      closeList();
      tableBuf.push(cells);
      continue;
    }
    closeTable();

    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      closeList();
      const level = Math.min(heading[1].length + 1, 6);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }
    const item = /^\s*[-*]\s+(.+)$/.exec(line);
    if (item) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${inline(item[1])}</li>`);
      continue;
    }
    closeList();
    if (line.trim() === "") continue;
    html.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  closeTable();
  return html.join("\n");
}
