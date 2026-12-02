"use client";

import { useActionState } from "react";
import { createTokenAction, type TokenActionState } from "@/lib/actions";

const initialState: TokenActionState = {};

export default function TokenManagerForm() {
  const [state, action, pending] = useActionState(createTokenAction, initialState);

  return (
    <div>
      <form action={action} className="inline" style={{ marginBottom: 12 }}>
        <input type="text" name="name" placeholder="Tên token (vd: claude-dev)" required />
        <button type="submit" disabled={pending}>
          {pending ? "Đang tạo…" : "Tạo token"}
        </button>
      </form>

      {state.error && (
        <div className="error-box" style={{ margin: "8px 0" }}>
          {state.error}
        </div>
      )}

      {state.token && (
        <div className="ok-box">
          <div>
            <strong>Token mới ({state.name}) — chỉ hiển thị một lần:</strong>
          </div>
          <pre style={{ margin: "8px 0" }}>{state.token}</pre>
          <div className="muted" style={{ fontSize: 12 }}>
            Cấu hình cho MCP agent (env <code>MF_TOKEN</code>):
          </div>
          <pre style={{ margin: "6px 0 0" }}>
            {JSON.stringify(
              {
                mcpServers: {
                  mindforge: {
                    type: "stdio",
                    command: "npx",
                    args: ["tsx", "src/mcp/main.ts"],
                    env: { MF_TOKEN: state.token },
                  },
                },
              },
              null,
              2,
            )}
          </pre>
        </div>
      )}
    </div>
  );
}
