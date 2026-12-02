// documents/[code]/page.tsx — chi tiết tài liệu: outline, trạng thái release/edited,
// nội dung markdown đã render, nút release.
import Link from "next/link";
import { api } from "@/lib/api";
import { releaseDocumentAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";
import { renderMarkdown } from "@/lib/markdown";

export const dynamic = "force-dynamic";

export default async function DocumentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const user = await requireUser();
  const { code } = await params;
  const { section } = await searchParams;
  const [map, spec] = await Promise.all([
    api.documentMap(code),
    api.documentSpec(code, section),
  ]);
  const release = releaseDocumentAction.bind(null, code);
  const canWriteDoc = hasPermission(user, "doc:write");

  return (
    <>
      <div className="row">
        <div className="grow">
          <h1>
            {map.code} — {map.title}
          </h1>
          <div className="row">
            <span className="badge info">{map.type}</span>
            {map.released ? (
              <span className="badge ok">v{map.release}</span>
            ) : (
              <span className="badge err">not released</span>
            )}
            {spec.changed && <span className="badge warn">edited since release</span>}
            {spec.section && (
              <span className="badge">
                section: {spec.sectionTitle ?? spec.section}
              </span>
            )}
          </div>
        </div>
        {canWriteDoc && (
          <form action={release}>
            <button type="submit">Release draft</button>
          </form>
        )}
      </div>

      {map.outline && (
        <>
          <h2>Outline</h2>
          <table>
            <tbody>
              {map.outline
                .filter((s) => s.anchor !== "_preamble")
                .map((s) => (
                  <tr key={s.anchor}>
                    <td style={{ paddingLeft: `${(s.level - 1) * 18 + 10}px` }}>
                      <Link href={`/documents/${map.code}?section=${s.anchor}`}>{s.title}</Link>
                    </td>
                    <td className="muted">{s.size} chars</td>
                    <td className="muted">{s.hash.slice(0, 8)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}

      {((map.cites?.length ?? 0) > 0 || (map.citedBy?.length ?? 0) > 0) && (
        <p className="muted">
          {(map.cites?.length ?? 0) > 0 ? `cites: ${map.cites!.join(", ")}` : ""}
          {(map.cites?.length ?? 0) > 0 && (map.citedBy?.length ?? 0) > 0 ? " · " : ""}
          {(map.citedBy?.length ?? 0) > 0 ? `cited by: ${map.citedBy!.join(", ")}` : ""}
        </p>
      )}

      <h2>Content</h2>
      {spec.markdown ? (
        <div
          className="markdown-body card"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(spec.markdown) }}
        />
      ) : (
        <p className="muted">{spec.note ?? "No content."}</p>
      )}
    </>
  );
}
