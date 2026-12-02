"use client";

import { useActionState } from "react";
import { registerAction, type ActionState } from "@/lib/actions";

const initialState: ActionState = {};

export default function RegisterForm() {
  const [state, action, pending] = useActionState(registerAction, initialState);

  return (
    <form action={action}>
      {state.error && (
        <div className="error-box" style={{ margin: "0 0 12px" }}>
          {state.error}
        </div>
      )}
      <div className="field">
        <label htmlFor="name">Tên hiển thị</label>
        <input id="name" type="text" name="name" placeholder="Nguyễn Văn A" required autoFocus />
      </div>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" type="email" name="email" placeholder="you@example.com" required />
      </div>
      <div className="field">
        <label htmlFor="password">Mật khẩu (tối thiểu 8 ký tự)</label>
        <input id="password" type="password" name="password" minLength={8} required />
      </div>
      <div className="field">
        <label htmlFor="confirmPassword">Xác nhận mật khẩu</label>
        <input id="confirmPassword" type="password" name="confirmPassword" minLength={8} required />
      </div>
      <button type="submit" disabled={pending} style={{ width: "100%", marginTop: 4 }}>
        {pending ? "Đang tạo tài khoản…" : "Đăng ký"}
      </button>
    </form>
  );
}
