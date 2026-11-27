# TODO — mindforge-personal

Phạm vi bản đầu: khối A (kho tài liệu) + C (luồng task có gate) + D (finding/guide), MCP stdio + CLI. Không làm REST API, web UI, khối B (màn/đồ thị).

## Khung project
- [x] `git init`, cài `@modelcontextprotocol/sdk@1.27.1`, `zod@3.25.76`, `typescript@5.9.3`, `@types/node`
- [x] `package.json`: `"type": "module"`, scripts `mcp` / `cli` / `test` / `check`
- [x] `tsconfig.json` (module nodenext, noEmit — Node 24 chạy `.ts` trực tiếp)
- [x] `.gitignore` (node_modules, *.db)

## Core
- [x] `server/src/core/db.ts` — mở SQLite, schema (documents, releases, tasks, task_scopes, task_blockers, plans, evidences, findings, fts_sections + fts_index trigram)
- [x] `server/src/core/markdown.ts` — parse section theo heading ATX, anchor slug, hash sha256-16
- [x] `server/src/core/documents.ts` — import file .md, draft đọc từ file nguồn, release snapshot + hash section, nạp FTS, `map_document` / `spec_document` / `document_images`
- [x] `server/src/core/docsearch.ts` — `search_documents` (FTS trigram + unreleased draft scan) và `find_document_conflicts` (value + table)
- [x] `server/src/core/findings.ts` — `propose_finding`, trả lời/từ chối qua CLI, đóng finding khi release đổi section
- [x] `server/src/core/tasks.ts` — máy trạng thái OPEN→IN_PROGRESS→IN_REVIEW→DONE, đủ tool khối C, luật chặn (blockedBy, unreleased, changedScopes, outsideFiles), assessedRisk, auto-approve policy assignee
- [x] `server/src/core/guides.ts` — text `get_guide` tự viết (overview, workflow, plan, evidence, finding, review, 6 lens)

## Lối vào
- [x] `server/src/mcp/main.ts` — MCP server stdio, 17 tool (A: 5, C: 9, D: 2, release_document: 1), instructions tự viết
- [x] `server/src/cli/main.ts` — `doc import|release|list|show`, `task new|list|show|approve|reject|gate|rebase|done|reopen|block`, `finding list|answer|reject`
- [x] `server/src/api/main.ts` — REST API (Hono) trên cùng core: documents/tasks/plans/evidence/findings/guides, zod validate body, 400/404 đúng
## Kiểm chứng
- [x] `server/test/smoke.ts` — MCP client thật qua stdio + CLI spawn thật: 35 checks, 0 failures (2026-11-27)
- [x] `tsc --noEmit` sạch
- [x] FTS5 trigram tìm được substring tiếng Nhật (positive + negative control)
- [x] Cập nhật `docs/mindforge-research.md` §8 trạng thái; commit

## Để sau (không làm trong bản này)
- Khối B: màn + đồ thị (`list_screens`, `map_screen`, `spec_screen`, `map_system`, `map_impact`, `screen_images`)
- REST API + web UI Next.js/React Flow
- Tìm theo nghĩa (embedding), `coverage.thin` nâng cao, `chokepoints`
- `harnessVersion` negotiation đầy đủ
- `document_images` trả binary đúng chuẩn MCP content (hiện trả base64 trong JSON)
- Archive document qua CLI; diff giữa hai release
