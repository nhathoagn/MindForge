// screens/page.tsx — danh sách màn hình, lọc theo module/type/status qua URL param.
import Link from "next/link";
import { api } from "@/lib/api";
import { upsertScreenAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ScreensPage({
  searchParams,
}: {
  searchParams: Promise<{ group?: string; type?: string; status?: string }>;
}) {
  const user = await requireUser();
  const filter = await searchParams;
  const [screens, allScreens] = await Promise.all([
    api.screens({
      group: filter.group,
      type: filter.type,
      status: filter.status,
    }),
    api.screens(),
  ]);
  const modules = [...new Set(allScreens.map((s) => s.module).filter((m): m is string => m !== null))].sort();
  const canWriteScreen = hasPermission(user, "screen:write");

  return (
    <>
      <h1>Screens</h1>

      <form method="get" className="inline" style={{ marginBottom: 14 }}>
        <select name="group" defaultValue={filter.group ?? ""} aria-label="Module filter">
          <option value="">all modules</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select name="type" defaultValue={filter.type ?? ""} aria-label="Type filter">
          <option value="">all types</option>
          <option value="detail">detail</option>
          <option value="list">list</option>
          <option value="report">report</option>
          <option value="input">input</option>
        </select>
        <select name="status" defaultValue={filter.status ?? ""} aria-label="Status filter">
          <option value="">all status</option>
          <option value="active">active</option>
          <option value="deprecated">deprecated</option>
        </select>
        <button type="submit">Filter</button>
        <Link href="/map" className="muted">
          System map →
        </Link>
      </form>

      {screens.length === 0 ? (
        <p className="muted">
          Chưa có màn hình. Import bằng CSV: <code>npm run cli -- screen import screens.csv</code>
        </p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Name</th>
              <th>Type</th>
              <th>Module</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {screens.map((s) => (
              <tr key={s.code}>
                <td>
                  <Link href={`/screens/${s.code}`}>{s.code}</Link>
                  {s.is_entry && <span className="badge info" style={{ marginLeft: 6 }}>entry</span>}
                </td>
                <td>{s.name}</td>
                <td>
                  <span className="badge">{s.type}</span>
                </td>
                <td className="muted">{s.module ?? "—"}</td>
                <td>
                  <span className={`badge ${s.status === "deprecated" ? "err" : "ok"}`}>{s.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {canWriteScreen && (
        <>
          <h2>Add or update screen</h2>
          <form action={upsertScreenAction} className="card">
            <div className="row">
              <input type="text" name="code" placeholder="Code (CA3020)" required style={{ width: 140 }} aria-label="Screen code" />
              <input type="text" name="name" placeholder="Name" required className="grow" aria-label="Screen name" />
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <select name="type" defaultValue="detail" aria-label="Screen type">
                <option value="detail">detail</option>
                <option value="list">list</option>
                <option value="report">report</option>
                <option value="input">input</option>
              </select>
              <input type="text" name="module" placeholder="Module" style={{ width: 160 }} aria-label="Module" />
              <input type="text" name="uiLink" placeholder="UI link (Figma…)" className="grow" aria-label="UI link" />
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              <input type="text" name="description" placeholder="Description" className="grow" aria-label="Description" />
              <label className="muted">
                <input type="checkbox" name="isEntry" /> entry point
              </label>
              <button type="submit">Save</button>
            </div>
          </form>
        </>
      )}
    </>
  );
}
