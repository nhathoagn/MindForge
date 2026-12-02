// conflicts/page.tsx — xung đột giữa các tài liệu đã release.
import Link from "next/link";
import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ConflictsPage() {
  await requireUser();
  const { total, conflicts } = await api.conflicts();
  return (
    <>
      <h1>Document conflicts</h1>
      <p className="muted">
        {total} xung đột tiềm năng giữa các tài liệu đã release — cùng chữ khác số, hoặc dòng bảng lệch một ô.
      </p>
      {conflicts.map((c, i) => (
        <div className="card" key={i}>
          <div className="row">
            <span className={`badge ${c.kind === "value" ? "warn" : "err"}`}>{c.kind}</span>
            <span className="muted">{c.note}</span>
          </div>
          {c.occurrences && (
            <table>
              <tbody>
                {c.occurrences.map((o, j) => (
                  <tr key={j}>
                    <td>
                      <Link href={`/documents/${o.documentCode}`}>{o.documentCode}</Link>{" "}
                      <span className="muted">v{o.release}</span>
                    </td>
                    <td>{o.sentence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {c.rows && (
            <table>
              <tbody>
                {c.rows.map((r, j) => (
                  <tr key={j}>
                    <td>
                      <Link href={`/documents/${r.documentCode}`}>{r.documentCode}</Link>{" "}
                      <span className="muted">v{r.release}</span>
                    </td>
                    {r.cells.map((cell, k) => (
                      <td key={k} style={k === c.cellIndex ? { color: "var(--error)" } : undefined}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      {conflicts.length === 0 && <p className="muted">Không phát hiện xung đột nào.</p>}
    </>
  );
}
