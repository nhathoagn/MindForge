import { api, type Role } from "@/lib/api";
import { toggleUserStatusAction, updateUserRoleAction } from "@/lib/actions";
import { hasPermission, requireUser } from "@/lib/auth";
import CreateUserForm from "./create-user-form";

export const dynamic = "force-dynamic";

const ROLES: Role[] = ["admin", "ba", "reviewer", "dev", "viewer"];

export default async function UsersPage() {
  const currentUser = await requireUser();
  if (!hasPermission(currentUser, "user:manage")) {
    return (
      <div className="error-box">
        403 Forbidden — Chỉ tài khoản <strong>admin</strong> mới có quyền quản lý người dùng và phân quyền.
      </div>
    );
  }

  const users = await api.users();

  return (
    <>
      <h1>Users & Roles</h1>
      <p className="muted">
        Phân quyền domain: <strong>admin</strong> (toàn quyền), <strong>ba</strong> (doc/screen/finding/tạo
        task), <strong>reviewer</strong> (duyệt plan/đóng task), <strong>dev</strong> (thực hiện task/propose
        finding), <strong>viewer</strong> (chỉ đọc).
      </p>

      <h2>Create user</h2>
      <CreateUserForm />

      <h2>All users ({users.length})</h2>
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>
                {u.name}
                {u.id === currentUser.id && (
                  <span className="badge info" style={{ marginLeft: 6 }}>
                    you
                  </span>
                )}
              </td>
              <td className="muted">{u.email}</td>
              <td>
                <form action={updateUserRoleAction.bind(null, u.id)} className="inline">
                  <select name="role" defaultValue={u.role} style={{ width: 120 }} aria-label={`Role for ${u.email}`}>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="secondary">
                    Save
                  </button>
                </form>
              </td>
              <td>
                <span className={`badge ${u.isActive ? "ok" : "err"}`}>
                  {u.isActive ? "active" : "inactive"}
                </span>
              </td>
              <td>
                <form action={toggleUserStatusAction.bind(null, u.id, !u.isActive)}>
                  <button type="submit" className={u.isActive ? "danger" : "secondary"}>
                    {u.isActive ? "Deactivate" : "Activate"}
                  </button>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
