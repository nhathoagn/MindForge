// findings/page.tsx — danh sách finding, trả lời/từ chối ngay trên trang.
import Link from "next/link";
import { api } from "@/lib/api";
import { answerFindingAction, rejectFindingAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function FindingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const user = await requireUser();
  const { status } = await searchParams;
  const findings = await api.findings(status ?? "open");
  const statuses = ["open", "answered", "rejected", "closed"];
  const canDecide = hasPermission(user, "finding:decide");

  return (
    <>
      <h1>Findings</h1>
      <div className="row">
        {statuses.map((s) => (
          <Link key={s} href={`/findings?status=${s}`}>
            <span className={`badge ${s === (status ?? "open") ? "info" : ""}`}>{s}</span>
          </Link>
        ))}
      </div>

      {findings.map((f) => (
        <div className="card" key={f.id}>
          <div className="row">
            <span className="badge warn">{f.kind}</span>
            <strong>
              #{f.id} — {f.documentCode ?? "(no document)"} § {f.section}
            </strong>
            <span className="muted grow" />
            <span className="muted">
              task <Link href={`/tasks/${f.taskCode}`}>{f.taskCode}</Link>
            </span>
          </div>
          <p>{f.description}</p>
          {f.quote && <pre>{f.quote}</pre>}
          {f.options.length > 0 && (
            <ul>
              {f.options.map((o, i) => (
                <li key={i}>{o}</li>
              ))}
            </ul>
          )}
          {f.answer && (
            <p>
              <span className="badge ok">{f.status}</span> {f.answer}
            </p>
          )}
          {f.status === "open" && canDecide && (
            <div className="actions">
              <form action={answerFindingAction.bind(null, f.id)} className="inline">
                <input type="text" name="answer" placeholder="answer — quyết định của BA" required />
                <button type="submit">Answer</button>
              </form>
              <form action={rejectFindingAction.bind(null, f.id)}>
                <button type="submit" className="danger">
                  Reject
                </button>
              </form>
            </div>
          )}
        </div>
      ))}
      {findings.length === 0 && <p className="muted">Không có finding nào ở trạng thái này.</p>}
    </>
  );
}
