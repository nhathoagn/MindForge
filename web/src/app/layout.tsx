import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "@/lib/actions";
import { getAuthState, hasPermission } from "@/lib/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mindforge Personal",
  description: "Design knowledge base with a gated task workflow",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { user } = await getAuthState();

  return (
    <html lang="en">
      <body>
        {user ? (
          <div className="shell">
            <nav>
              <div className="brand">Mindforge</div>
              <Link href="/">Overview</Link>
              <Link href="/documents">Documents</Link>
              <Link href="/tasks">Tasks</Link>
              <Link href="/screens">Screens</Link>
              <Link href="/map">System Map</Link>
              <Link href="/findings">Findings</Link>
              <Link href="/conflicts">Conflicts</Link>
              <Link href="/search">Search</Link>
              <Link href="/account">Account</Link>
              {hasPermission(user, "user:manage") && <Link href="/users">Users</Link>}

              <div className="nav-footer">
                <div className="nav-user">
                  <div>
                    <strong>{user.name}</strong>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {user.email}
                  </div>
                  <div style={{ marginTop: 4 }}>
                    <span className="badge info">{user.role}</span>
                  </div>
                </div>
                <form action={logoutAction}>
                  <button type="submit" className="secondary" style={{ width: "100%" }}>
                    Logout
                  </button>
                </form>
              </div>
            </nav>
            <main>{children}</main>
          </div>
        ) : (
          <div className="auth-shell">{children}</div>
        )}
      </body>
    </html>
  );
}
