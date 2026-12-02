// documents/page.tsx — danh sách tài liệu trong kho.
import Link from "next/link";
import { api } from "@/lib/api";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function DocumentsPage() {
  await requireUser();
  const docs = await api.documents();
  return (
    <>
      <h1>Documents</h1>
      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Title</th>
            <th>Type</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id}>
              <td>
                <Link href={`/documents/${d.code}`}>{d.code}</Link>
              </td>
              <td>{d.title}</td>
              <td>
                <span className={`badge ${d.type === "common" ? "info" : ""}`}>{d.type}</span>
              </td>
              <td className="muted">{d.updated_at.slice(0, 10)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {docs.length === 0 && (
        <p className="muted">
          Chưa có tài liệu. Import bằng CLI: <code>node server/src/cli/main.ts doc import file.md</code>
        </p>
      )}
    </>
  );
}
