// map/page.tsx — system map: đồ thị màn hình toàn hệ thống + form thêm transition.
import { api } from "@/lib/api";
import { addTransitionAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";
import SystemMapCanvas from "./system-map-canvas";

export const dynamic = "force-dynamic";

export default async function SystemMapPage() {
  const user = await requireUser();
  const map = await api.systemMap();
  const codes = map.modules.flatMap((m) => m.screens.map((s) => s.code)).sort();
  const canWriteScreen = hasPermission(user, "screen:write");

  return (
    <>
      <h1>System Map</h1>
      {map.stats.screens === 0 ? (
        <p className="muted">
          Chưa có màn hình nào. Thêm ở trang <a href="/screens">Screens</a> hoặc import CSV.
        </p>
      ) : (
        <SystemMapCanvas map={map} />
      )}

      {canWriteScreen && (
        <>
          <h2>Add transition</h2>
          <form action={addTransitionAction} className="card">
            <div className="row">
              <select name="fromScreen" required aria-label="From screen" style={{ width: 200 }}>
                <option value="">from…</option>
                {codes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select name="toScreen" required aria-label="To screen" style={{ width: 200 }}>
                <option value="">to…</option>
                {codes.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <input type="text" name="trigger" placeholder="Trigger (button, action…)" className="grow" aria-label="Trigger" />
              <select name="role" defaultValue="main" aria-label="Transition role" style={{ width: 120 }}>
                <option value="main">main</option>
                <option value="side">side</option>
              </select>
              <button type="submit">Add</button>
            </div>
          </form>
        </>
      )}

      <h2>Legend</h2>
      <ul className="muted">
        <li>Viền xanh — entry point; viền đỏ đứt nét — deprecated</li>
        <li>Cạnh nét liền — transition main; nét đứt — side</li>
        <li>Click một màn để mở trang chi tiết; zoom in để thấy tên trigger trên cạnh</li>
      </ul>
    </>
  );
}
