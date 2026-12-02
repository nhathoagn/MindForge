"use client";

import { useActionState } from "react";
import { createUserAction, type ActionState } from "@/lib/actions";

const initialState: ActionState = {};

export default function CreateUserForm() {
  const [state, action, pending] = useActionState(createUserAction, initialState);

  return (
    <form action={action} className="card">
      {state.error && (
        <div className="error-box" style={{ margin: "0 0 10px" }}>
          {state.error}
        </div>
      )}
      {state.ok && (
        <div className="ok-box" style={{ margin: "0 0 10px" }}>
          {state.ok}
        </div>
      )}
      <div className="row">
        <input type="text" name="name" placeholder="Name" required style={{ width: 170 }} aria-label="Name" />
        <input type="email" name="email" placeholder="Email" required className="grow" aria-label="Email" />
        <input
          type="password"
          name="password"
          placeholder="Password (min 8)"
          minLength={8}
          required
          style={{ width: 170 }}
          aria-label="Password"
        />
        <select name="role" defaultValue="dev" style={{ width: 130 }} aria-label="Role">
          <option value="viewer">viewer</option>
          <option value="dev">dev</option>
          <option value="ba">ba</option>
          <option value="reviewer">reviewer</option>
          <option value="admin">admin</option>
        </select>
        <button type="submit" disabled={pending}>
          {pending ? "Creating…" : "Create user"}
        </button>
      </div>
    </form>
  );
}
