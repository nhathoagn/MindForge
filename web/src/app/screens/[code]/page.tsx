// screens/[code]/page.tsx — chi tiết một màn hình: transition vào/ra, document liên kết,
// impact analysis, và form liên kết/gỡ document + deprecate.
import Link from "next/link";
import { api, type ScreenSpec } from "@/lib/api";
import { deprecateScreenAction, linkDocumentAction, unlinkDocumentAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

function transitionRows(spec: ScreenSpec) {
  const outgoing = spec.transitions.filter((t) => t.from_screen === spec.code);
  const incoming = spec.transitions.filter((t) => t.to_screen === spec.code);
  return { outgoing, incoming };
}

export default async function ScreenDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const { code } = await params;
  const [spec, impact, docs] = await Promise.all([
    api.screenSpec(code),
    api.screenImpact(code),
    api.documents(),
  ]);
  const { outgoing, incoming } = transitionRows(spec);
  const canWriteScreen = hasPermission(user, "screen:write");

  return (
    <>
      <div className="row">
        <h1 className="grow">
          {spec.code} — {spec.name}
        </h1>
        <span className="badge">{spec.type}</span>
        <span className={`badge ${spec.status === "deprecated" ? "err" : "ok"}`}>{spec.status}</span>
        {spec.module && <span className="badge info">{spec.module}</span>}
      </div>
      {spec.description && <p className="muted">{spec.description}</p>}
      {spec.uiLink && (
        <p>
          <a href={spec.uiLink} target="_blank" rel="noreferrer">
            UI reference ↗
          </a>
        </p>
      )}

      {canWriteScreen && spec.status === "active" && (
        <div className="actions">
          <form action={deprecateScreenAction.bind(null, spec.code)}>
            <button type="submit" className="danger">
              Deprecate
            </button>
          </form>
        </div>
      )}

      <div className="row">
        <div className="grow" style={{ minWidth: 300 }}>
          <h2>Outgoing ({outgoing.length})</h2>
          <table>
            <thead>
              <tr>
                <th>To</th>
                <th>Trigger</th>
                <th>Role</th>
              </tr>
            </thead>
            <tbody>
              {outgoing.map((t) => (
                <tr key={t.id}>
                  <td>
                    <Link href={`/screens/${t.to_screen}`}>{t.to_screen}</Link>
                  </td>
                  <td className="muted">{t.trigger ?? "—"}</td>
                  <td>
                    <span className={`badge ${t.role === "side" ? "" : "info"}`}>{t.role}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {outgoing.length === 0 && <p className="muted">Không có transition đi ra.</p>}
        </div>
        <div className="grow" style={{ minWidth: 300 }}>
          <h2>Incoming ({incoming.length})</h2>
          <table>
            <thead>
              <tr>
                <th>From</th>
                <th>Trigger</th>
                <th>Role</th>
              </tr>
            </thead>
            <tbody>
              {incoming.map((t) => (
                <tr key={t.id}>
                  <td>
                    <Link href={`/screens/${t.from_screen}`}>{t.from_screen}</Link>
                  </td>
                  <td className="muted">{t.trigger ?? "—"}</td>
                  <td>
                    <span className={`badge ${t.role === "side" ? "" : "info"}`}>{t.role}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {incoming.length === 0 && <p className="muted">Không có transition đi vào — có thể là entry.</p>}
        </div>
      </div>

      <h2>Linked documents ({spec.documents.length})</h2>
      <table>
        <thead>
          <tr>
            <th>Document</th>
            <th>Title</th>
            <th>Release</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {spec.documents.map((d) => (
            <tr key={d.document_code}>
              <td>
                <Link href={`/documents/${d.document_code}`}>{d.document_code}</Link>
              </td>
              <td>{d.title}</td>
              <td className="muted">{d.release === null ? "unreleased" : `v${d.release}`}</td>
              <td>
                {canWriteScreen && (
                  <form action={unlinkDocumentAction.bind(null, spec.code, d.document_code)}>
                    <button type="submit" className="secondary">
                      Detach
                    </button>
                  </form>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {spec.documents.length === 0 && <p className="muted">Chưa có document nào liên kết.</p>}

      {canWriteScreen && (
        <form action={linkDocumentAction.bind(null, spec.code)} className="inline">
          <select name="documentCode" required aria-label="Document to link">
            <option value="">link a document…</option>
            {docs
              .filter((d) => !spec.documents.some((linked) => linked.document_code === d.code))
              .map((d) => (
                <option key={d.code} value={d.code}>
                  {d.code} — {d.title}
                </option>
              ))}
          </select>
          <button type="submit">Link</button>
        </form>
      )}

      <h2>Impact preview</h2>
      {impact.impacted.length === 0 ? (
        <p className="muted">Màn này không dẫn tới màn nào khác.</p>
      ) : (
        <ul>
          {impact.impacted.map((i) => (
            <li key={i.code}>
              <Link href={`/screens/${i.code}`}>{i.code}</Link>{" "}
              <span className="muted">depth {i.depth}</span>
              {impact.checkpoints.includes(i.code) && (
                <span className="badge warn" style={{ marginLeft: 6 }}>
                  checkpoint
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
