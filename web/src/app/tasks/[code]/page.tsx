// tasks/[code]/page.tsx — chi tiết task: gate state, plan mới nhất + nút duyệt/từ chối,
// rebase khi scope đổi, done/reopen khi in_review.
import { api } from "@/lib/api";
import {
  approvePlanAction,
  doneTaskAction,
  rebaseTaskAction,
  rejectPlanAction,
  reopenTaskAction,
} from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function TaskDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  const { code } = await params;
  const [task, gate] = await Promise.all([api.task(code), api.gate(code)]);
  const plan = gate.plan;
  const canRebase = hasPermission(user, "task:rebase");
  const canReview = hasPermission(user, "task:review");
  const canApprove =
    canReview || (hasPermission(user, "task:work") && gate.gatePolicy === "assignee");

  return (
    <>
      <h1>
        {task.code} — {task.intent}
      </h1>
      <div className="row">
        <span className="badge info">{task.status}</span>
        <span className="badge">{gate.gatePolicy} gate</span>
        {task.assignee && <span className="muted">assignee: {task.assignee}</span>}
        {task.due && <span className="muted">due: {task.due}</span>}
      </div>

      <div className="card">
        <div className="row">
          <span>
            <span className="muted">next:</span> <strong>{gate.next.actor}</strong> → {gate.next.action}
          </span>
        </div>
        <p className="muted">{gate.next.detail}</p>
        <p className="muted">
          covers: {task.scopes.map((s) => `${s.kind}: ${s.target_code}`).join(", ") || "(none)"}
          {task.openFindings > 0 && ` · ${task.openFindings} open finding(s)`}
        </p>
      </div>

      {task.changedScopes.length > 0 && (
        <div className="card">
          <h2>Changed scopes</h2>
          <table>
            <tbody>
              {task.changedScopes.map((c) => (
                <tr key={c.documentCode}>
                  <td>{c.documentCode}</td>
                  <td className="muted">
                    baseline v{c.baseline} → latest v{c.latest}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {canRebase && (
            <form action={rebaseTaskAction.bind(null, task.code)}>
              <button type="submit" className="secondary">
                Rebase to latest releases
              </button>
            </form>
          )}
        </div>
      )}

      {plan && (
        <div className="card">
          <div className="row">
            <h2 className="grow">Plan #{plan.id}</h2>
            <span className={`badge ${plan.status === "approved" ? "ok" : plan.status === "rejected" ? "err" : "warn"}`}>
              {plan.status}
            </span>
            <span className="badge">
              risk {plan.risk} / assessed {plan.assessedRisk}
            </span>
          </div>
          <p>{plan.payload.summary}</p>
          {plan.payload.willDo.length > 0 && (
            <>
              <h2>Will do</h2>
              <ul>
                {plan.payload.willDo.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </>
          )}
          {plan.payload.wontDo.length > 0 && (
            <>
              <h2>Won't do</h2>
              <ul>
                {plan.payload.wontDo.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </>
          )}
          {plan.payload.files && plan.payload.files.length > 0 && (
            <p className="muted">files: {plan.payload.files.join(", ")}</p>
          )}
          {plan.payload.checks && plan.payload.checks.length > 0 && (
            <p className="muted">
              checks: {plan.payload.checks.map((c) => `${c.name} (${c.command})`).join("; ")}
            </p>
          )}
          {plan.payload.questions && plan.payload.questions.length > 0 && (
            <>
              <h2>Questions</h2>
              <ul>
                {plan.payload.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
            </>
          )}
          {plan.decidedBy && (
            <p className="muted">
              decided by {plan.decidedBy}
              {plan.decisionNote ? ` — ${plan.decisionNote}` : ""}
            </p>
          )}

          {plan.status === "pending" && (canApprove || canReview) && (
            <div className="actions">
              {canApprove && (
                <form action={approvePlanAction.bind(null, task.code, plan.id)} className="inline">
                  <input type="text" name="note" placeholder="note (optional)" />
                  <button type="submit">Approve</button>
                </form>
              )}
              {canReview && (
                <form action={rejectPlanAction.bind(null, task.code, plan.id)} className="inline">
                  <input type="text" name="note" placeholder="reason" />
                  <button type="submit" className="danger">
                    Reject
                  </button>
                </form>
              )}
            </div>
          )}
          <p className="muted">evidence submitted: {gate.evidenceCount}</p>
        </div>
      )}

      {task.status === "in_review" && canReview && (
        <div className="actions">
          <form action={doneTaskAction.bind(null, task.code)}>
            <button type="submit">Close task (done)</button>
          </form>
          <form action={reopenTaskAction.bind(null, task.code)}>
            <button type="submit" className="secondary">
              Reopen
            </button>
          </form>
        </div>
      )}
      {task.status === "done" && canReview && (
        <form action={reopenTaskAction.bind(null, task.code)}>
          <button type="submit" className="secondary">
            Reopen
          </button>
        </form>
      )}
    </>
  );
}
