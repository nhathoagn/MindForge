# TODO — mindforge-personal

Phạm vi hiện tại: khối A (kho tài liệu) + B (màn/đồ thị) + C (luồng task có gate) + D (finding/guide),
trên NestJS + PostgreSQL. Lối vào: MCP stdio + CLI + REST API + web UI Next.js.

## Khung project
- [x] `git init`, cài `@modelcontextprotocol/sdk@1.27.1`, `zod@3.25.76`, `typescript@5.9.3`, `@types/node`
- [x] NestJS (`@nestjs/core` + `common` + `platform-express`), `pg`, `tsx` runner (Node 24 không transform decorators)
- [x] PostgreSQL Docker `mindforge-pg` (port 15432, extension pg_trgm)
- [x] Tách `server/` (BE) và `web/` (FE Next.js 16)

## Core (NestJS injectable, mọi inject có `@Inject` tường minh vì esbuild không emit paramtypes)
- [x] `server/src/core/db.ts` — pool pg + migration additive (CREATE IF NOT EXISTS), int8 → number parser
- [x] `server/src/core/markdown.ts` — parse section theo heading ATX, anchor slug, hash sha256-16
- [x] `server/src/core/documents.service.ts` — import file .md, draft đọc từ file nguồn, release snapshot + hash section, nạp FTS, map/spec/images
- [x] `server/src/core/docsearch.service.ts` — search (pg_trgm ILIKE + unreleased draft scan) và find_conflicts (value + table)
- [x] `server/src/core/findings.service.ts` — propose, answer/reject, đóng finding khi release đổi section
- [x] `server/src/core/tasks.service.ts` — máy trạng thái + luật chặn (blockedBy, unreleased, changedScopes, outsideFiles), assessedRisk, auto-approve
- [x] `server/src/core/screens.service.ts` — khối B: CRUD, CSV import, link document, system map, impact BFS + checkpoint
- [x] `server/src/core/guides.ts` — text get_guide tự viết
- [x] `server/src/core/bootstrap.ts` — createCore() dùng chung cho MCP/CLI/test

## Lối vào
- [x] `server/src/mcp/main.ts` — MCP server stdio, 23 tool (A: 5, B: 6, C: 9, D: 2, release_document: 1)
- [x] `server/src/cli/main.ts` — doc/screen/task/finding commands, kể cả `screen import` CSV và `screen transition`
- [x] `server/src/api/main.ts` + `api.controller.ts` — REST NestJS, zod validate, lỗi trả `{error}`, 400/404 đúng
- [x] `web/` — Overview/Documents/Tasks/Findings/Conflicts/Search + Screens (list/detail) + System Map (SVG pan/zoom tự viết)

## Kiểm chứng
- [x] `server/test/smoke.ts` — MCP client thật + CLI spawn thật + REST spawn thật: 55 checks, 0 failures (2026-11-27)
- [x] tsc sạch cả server và web; `next build` xanh 11 route
- [x] FTS pg_trgm tìm được substring tiếng Nhật (trong smoke test)
- [x] Verify trình duyệt: map render/click/zoom, form thêm transition, deprecate end-to-end
- [ ] Commit sau khi handoff được duyệt

## Để sau
- Tìm theo nghĩa (embedding), `coverage.thin` nâng cao
- `harnessVersion` negotiation đầy đủ
- `document_images`/`screen_images` trả binary đúng chuẩn MCP content (hiện trả base64 trong JSON)
- Archive document qua CLI; diff giữa hai release
- Layout đồ thị thông minh hơn (hiện module-grid đơn giản); tránh chồng label khi zoom thấp
