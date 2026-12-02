import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import RegisterForm from "./register-form";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const user = await getCurrentUser();
  if (user) redirect("/");

  return (
    <div className="auth-card">
      <h1>Đăng ký tài khoản</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        Tài khoản đầu tiên tự động có quyền <strong>admin</strong>; các tài khoản sau mặc định là{" "}
        <strong>viewer</strong>.
      </p>
      <RegisterForm />
      <p className="muted" style={{ marginTop: 14, marginBottom: 0 }}>
        Đã có tài khoản? <Link href="/login">Đăng nhập</Link>
      </p>
    </div>
  );
}
