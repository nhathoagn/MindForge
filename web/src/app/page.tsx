// page.tsx — overview: số liệu tổng và việc cần làm ngay.
import Link from "next/link";
import { redirect } from "next/navigation";
import { api, type DocRow, type FindingRow, type TaskView } from "@/lib/api";
import { getAuthState } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const { user, apiError } = await getAuthState();
  if (apiError) {
    return (
      <div className="error-box">
        Không kết nối được REST API: {apiError}. Chạy <code>npm run api</code> trong <code>server/</code> trước.
      </div>
    );
  }
  if (!user) {
    redirect("/login");
  }

  let error: string | null = null;
  let docs: DocRow[] = [];
  let tasks: TaskView[] = [];
  let findings: FindingRow[] = [];
  try {
    [docs, tasks, findings] = await Promise.all([
      api.documents(),
      api.tasks(),
      api.findings("open"),
    ]);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  if (error) {
    return (
      <div className="error-box">
        Không kết nối được REST API: {error}. Chạy <code>npm run api</code> trong <code>server/</code> trước.
      </div>
    );
  }

  const active = tasks.filter((t) => t.status !== "done");
  const needMe = active.filter((t) => t.nextStep.actor !== "dev");

  return (
    <>
      <h1>Overview</h1>
      <div className="row">
        <div className="card grow">
          <div className="muted">Documents</div>
          <h2>{docs.length}</h2>
        </div>
        <div className="card grow">
          <div className="muted">Open tasks</div>
          <h2>{active.length}</h2>
        </div>
        <div className="card grow">
          <div className="muted">Open findings</div>
          <h2>{findings.length}</h2>
        </div>
      </div>

      <h2>Needs you</h2>
      {needMe.length === 0 ? (
        <p className="muted">Không có việc nào đang chờ bạn.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Actor</th>
              <th>Next step</th>
            </tr>
          </thead>
          <tbody>
            {needMe.map((t) => (
              <tr key={t.code}>
                <td>
                  <Link href={`/tasks/${t.code}`}>{t.code}</Link> — {t.intent}
                </td>
                <td>
                  <span className="badge warn">{t.nextStep.actor}</span>
                </td>
                <td>{t.nextStep.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
