# mindforge-personal

Bản dựng lại MindForge cho một người dùng: kho tài liệu thiết kế có release bất biến + luồng task có gate (plan → duyệt → evidence → review), màn hình và đồ thị hệ thống.

## Cấu trúc

```
server/   Backend — Node 24 + TypeScript, chạy qua tsx (esbuild, không build)
          NestJS DI + PostgreSQL (pg driver, pg_trgm cho full-text)
  src/core/   domain logic: db, documents, docsearch, findings, tasks, screens, guides
  src/mcp/    MCP server stdio — 23 tool, agent dùng
  src/cli/    CLI — BA/người duyệt: import, release, duyệt/đóng task, screens CSV
  src/api/    REST API NestJS (port 8787) — web UI đọc/ghi qua đây
  test/       smoke.ts — MCP client thật + CLI spawn thật + REST spawn thật
web/      Frontend — Next.js 16 App Router, server components + server actions
          gọi REST API qua src/lib/api.ts; không import code BE
docs/     mindforge-research.md — khảo sát MindForge gốc + quyết định thiết kế
```

## Chạy

Cần PostgreSQL có extension pg_trgm. Dev dùng Docker Compose (file `docker-compose.yml` ở root):

```sh
docker compose up -d db    # mindforge-pg trên localhost:15432, data trong volume mindforge-pgdata2
```

Lưu ý: nếu container `mindforge-pg` đã tồn tại từ trước (tạo tay bằng `docker run`), compose không
nhận được nó — hoặc dùng tiếp container cũ, hoặc xoá container cũ (mất data trong đó) rồi `up -d`.

```sh
cd server && npm ci
npm run api     # REST API  → http://localhost:8787/api
npm run mcp     # MCP server stdio — đăng ký vào agent
npm run cli -- <lệnh>   # CLI tay
npm test        # smoke end-to-end (tạo database mf_smoke_<pid> riêng, không đụng data thật)
npm run check   # tsc --noEmit

cd ../web && npm ci
npm run build && npm start   # → http://localhost:3100
```

Biến môi trường: `MF_DATABASE_URL` (mặc định `postgres://postgres:postgres@localhost:15432/mindforge`),
`MF_PORT` (mặc định 8787), `MF_API` phía web (mặc định `http://localhost:8787`).

## Xác thực & Phân quyền (RBAC)

- **Vai trò domain**:
  - `admin`: toàn quyền + quản lý người dùng/vai trò (`/users`).
  - `ba`: quản lý document (`import`/`release`), screen/transition, tạo task, rebase, trả lời/từ chối finding.
  - `reviewer`: duyệt/từ chối plan, rebase, đóng/mở lại task (`done`/`reopen`).
  - `dev`: đọc spec, thực hiện task (`start_work`, `submit_plan`, `submit_evidence`, `report_review`/`report_result`), duyệt plan khi `gate_policy = assignee`, `propose_finding`.
  - `viewer`: chỉ đọc.
- **Đăng ký**: tài khoản đầu tiên tự động là `admin`; các tài khoản đăng ký sau mặc định là `viewer` (admin phân quyền qua `/users` hoặc CLI).
- **Web UI & REST API**: bắt buộc đăng nhập (`/login`, `/register`); quản lý Personal/MCP Token tại `/account`.
- **MCP**: mặc định chạy local với quyền `admin`. Truyền `MF_TOKEN=<mfp_...>` (hoặc `MF_REQUIRE_MCP_AUTH=true`) để ép MCP server xác thực và kiểm tra phân quyền theo vai trò chủ token.
- **CLI**: mặc định chạy local với quyền `admin`; hỗ trợ `--token <token>` hoặc `--as <email>`, và các lệnh `user register|list|role|activate|deactivate`, `token create|list|revoke`.

## MCP cho agent

`.claude.json` hoặc tương đương:

```json
{
  "mcpServers": {
    "mindforge": {
      "type": "stdio",
      "command": "npx",
      "args": ["tsx", "src/mcp/main.ts"],
      "cwd": "D:/code/mindforge-personal/server"
    }
  }
}
```

## Quyết định thiết kế riêng (khác MindForge gốc)

- Runner `tsx` thay vì type-strip của Node: Node 24 không transform decorators, mà NestJS cần.
  Hệ quả: esbuild không emit `design:paramtypes` → mọi constructor injection phải `@Inject()` tường minh.
- Full-text bằng `pg_trgm` + ILIKE với GIN index — substring và tiếng Nhật đều đúng, không cần embedding.
- `document_images` trả binary dạng base64 trong JSON thay vì MCP ImageContent chuẩn.
- Test tạo database mới mỗi lần chạy (`mf_smoke_<pid>`), không drop — tránh mọi thao tác hủy dữ liệu.
- System map vẽ bằng SVG pan/zoom tự viết, không dependency đồ thị; layout module-grid tính client-side.
