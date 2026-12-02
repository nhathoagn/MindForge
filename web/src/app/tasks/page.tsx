// tasks/page.tsx — danh sách task kèm nextStep + form tạo task mới.
import Link from "next/link";
import { api } from "@/lib/api";
import { createTaskAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

function statusBadge(status: string): string {
  if (status === "done") return "badge ok";
  if (status === "in_review") return "badge info";
  return "badge warn";
}

export default async function TasksPage() {
  const user = await requireUser();
  const [tasks, docs] = await Promise.all([api.tasks(), api.documents()]);
  const canCreateTask = hasPermission(user, "task:create");
  return (
    <>
      <h1>Tasks</h1>

      {canCreateTask && (
        <div className="card">
          <form action={createTaskAction}>
            <div className="row">
              <div className="grow">
                <input type="text" name="intent" placeholder="Intent — việc cần làm" required />
              </div>
              <select name="gate" defaultValue="reviewer">
                <option value="reviewer">gate: reviewer</option>
                <option value="assignee">gate: assignee</option>
              </select>
              <button type="submit">New task</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className="muted">scope documents:</span>
              {docs.map((d) => (
                <label key={d.id} style={{ whiteSpace: "nowrap" }}>
                  <input type="checkbox" name="doc" value={d.code} style={{ width: "auto" }} /> {d.code}
                </label>
              ))}
            </div>
          </form>
        </div>
      )}

      <table>
        <thead>
          <tr>
            <th>Code</th>
            <th>Intent</th>
            <th>Status</th>
            <th>Next step</th>
            <th>Covers</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((t) => (
            <tr key={t.code}>
              <td>
                <Link href={`/tasks/${t.code}`}>{t.code}</Link>
              </td>
              <td>{t.intent}</td>
              <td>
                <span className={statusBadge(t.status)}>{t.status}</span>
                {t.changedScopes.length > 0 && <span className="badge err"> changed</span>}
              </td>
              <td>
                <span className="muted">{t.nextStep.actor}:</span> {t.nextStep.action}
              </td>
              <td className="muted">{t.scopes.map((s) => s.target_code).join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {tasks.length === 0 && <p className="muted">Chưa có task nào.</p>}
    </>
  );
}
