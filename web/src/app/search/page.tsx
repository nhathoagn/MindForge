// search/page.tsx — full-text search qua REST API; query truyền bằng URL param.
import Link from "next/link";
import { api, type SearchResult } from "@/lib/api";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireUser();
  const { q } = await searchParams;
  const query = q?.trim() ?? "";
  let result: SearchResult | null = null;
  let error: string | null = null;
  if (query) {
    try {
      result = await api.search([query]);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <>
      <h1>Search</h1>
      <form method="GET" action="/search">
        <div className="row">
          <div className="grow">
            <input type="search" name="q" defaultValue={query} placeholder="Tìm trong các tài liệu đã release…" />
          </div>
          <button type="submit">Search</button>
        </div>
      </form>

      {error && <div className="error-box">{error}</div>}

      {result && (
        <>
          {result.coverage.thin.length > 0 && (
            <p className="badge warn">không có section nào khớp: {result.coverage.thin.join(", ")}</p>
          )}
          {result.passages.map((p, i) => (
            <div className="card" key={i}>
              <div className="row">
                <Link href={`/documents/${p.documentCode}?section=${p.anchor}`}>
                  {p.documentCode}
                </Link>
                <strong>{p.sectionTitle}</strong>
                <span className="muted grow" />
                <span className="muted">{p.why}</span>
              </div>
              <pre>{p.text.slice(0, 1200)}{p.text.length > 1200 ? "\n…" : ""}</pre>
            </div>
          ))}
          {result.passages.length === 0 && <p className="muted">Không có kết quả.</p>}
        </>
      )}
    </>
  );
}
