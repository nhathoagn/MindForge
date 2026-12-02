import { api } from "@/lib/api";
import { revokeTokenAction } from "@/lib/actions";
import { requireUser } from "@/lib/auth";
import TokenManagerForm from "./token-manager";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const user = await requireUser();
  const tokens = await api.tokens();

  return (
    <>
      <h1>Account</h1>

      <div className="card">
        <div className="row">
          <div className="grow">
            <div>
              <strong>{user.name}</strong> <span className="muted">({user.email})</span>
            </div>
            <div style={{ marginTop: 6 }}>
              Role: <span className="badge info">{user.role}</span>{" "}
              <span className={`badge ${user.isActive ? "ok" : "err"}`}>
                {user.isActive ? "active" : "inactive"}
              </span>
            </div>
          </div>
        </div>
        <div style={{ marginTop: 10 }}>
          <span className="muted">Permissions: </span>
          {user.permissions.map((p) => (
            <span key={p} className="badge" style={{ marginRight: 4, marginTop: 4 }}>
              {p}
            </span>
          ))}
        </div>
      </div>

      <h2>Personal / MCP Tokens</h2>
      <p className="muted">
        Dùng token <code>mfp_…</code> cho REST API (<code>Authorization: Bearer</code>) hoặc MCP server (
        <code>MF_TOKEN</code>). Quyền của token đi theo vai trò hiện tại của tài khoản.
      </p>

      <div className="card">
        <TokenManagerForm />

        {tokens.length === 0 ? (
          <p className="muted" style={{ marginBottom: 0 }}>
            Chưa có token nào.
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Prefix</th>
                <th>Last used</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td>
                    <code>{t.tokenPrefix}…</code>
                  </td>
                  <td className="muted">{t.lastUsedAt ? t.lastUsedAt.slice(0, 19).replace("T", " ") : "never"}</td>
                  <td>
                    <span className={`badge ${t.revokedAt ? "err" : "ok"}`}>
                      {t.revokedAt ? "revoked" : "active"}
                    </span>
                  </td>
                  <td>
                    {!t.revokedAt && (
                      <form action={revokeTokenAction.bind(null, t.id)}>
                        <button type="submit" className="danger">
                          Revoke
                        </button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
