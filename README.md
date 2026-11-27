# mindforge-personal

Bản dựng lại MindForge cho một người dùng: kho tài liệu thiết kế có release bất biến + luồng task có gate (plan → duyệt → evidence → review).

## Cấu trúc

```
server/   Backend — Node 24 + TypeScript (chạy .ts trực tiếp, không build)
  src/core/    domain logic: db (SQLite + FTS5), markdown parser, documents,
               docsearch, findings, tasks (state machine + gate), guides
  src/mcp/     MCP server stdio — 17 tool cho agent (Claude Code, omp, …)
  src/cli/     CLI cho BA/người duyệt
  src/api/     REST API (Hono) — backend cho web UI
  test/        smoke end-to-end (MCP client thật + CLI + API, 47 checks)
web/      Frontend — Next.js 16 App Router, server-rendered, gọi REST API
docs/     ghi chú khảo sát MindForge gốc + quyết định thiết kế
```

Hai package độc lập, mỗi package một `package.json` và `node_modules` riêng. FE không import code BE; giao tiếp duy nhất qua HTTP.

## Chạy

```sh
# backend — MCP cho agent (đăng ký trong MCP config của agent):
node server/src/mcp/main.ts

# backend — CLI cho người dùng:
node server/src/cli/main.ts doc import path/to/spec.md
node server/src/cli/main.ts doc release SPEC-CODE

# backend — REST API (mặc định port 8787, đổi bằng MF_PORT):
node server/src/api/main.ts

# frontend (cần REST API đang chạy; MF_API để trỏ chỗ khác):
cd web && npm run dev        # dev, port 3000
cd web && npm run build && npm start   # production
```

Database: `~/.mindforge/mindforge.db`, đổi bằng biến `MF_DB`.

## Kiểm chứng

```sh
cd server && npm run check   # tsc
cd server && npm test        # 47 checks end-to-end
cd web && npm run check      # tsc
cd web && npm run build      # next build
```
