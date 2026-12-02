import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const user = await getCurrentUser();
  if (user) redirect("/");

  return (
    <div className="auth-card">
      <h1>Đăng nhập Mindforge</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Đăng nhập để truy cập kho tài liệu, task và system map.
      </p>
      <LoginForm />
      <p className="muted" style={{ marginTop: 14, marginBottom: 0 }}>
        Chưa có tài khoản? <Link href="/register">Đăng ký</Link>
      </p>
    </div>
  );
}
