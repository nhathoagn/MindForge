"use client";

import { useActionState } from "react";
import { loginAction, type ActionState } from "@/lib/actions";

const initialState: ActionState = {};

export default function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, initialState);

  return (
    <form action={action}>
      {state.error && (
        <div className="error-box" style={{ margin: "0 0 12px" }}>
          {state.error}
        </div>
      )}
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" type="email" name="email" placeholder="you@example.com" required autoFocus />
      </div>
      <div className="field">
        <label htmlFor="password">Mật khẩu</label>
        <input id="password" type="password" name="password" required />
      </div>
      <button type="submit" disabled={pending} style={{ width: "100%", marginTop: 4 }}>
        {pending ? "Đang đăng nhập…" : "Đăng nhập"}
      </button>
    </form>
  );
}
