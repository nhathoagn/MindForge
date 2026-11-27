# MindForge — ghi chú khảo sát

Ngày khảo sát: 2026-11-27. Mục đích: dựng lại một bản MindForge cho cá nhân.
Mọi thao tác khảo sát chỉ đọc (GET, MCP tool đọc, snapshot trình duyệt). Không tạo hay sửa dữ liệu nào.

## 1. Kết nối

| Mục | Giá trị | Nguồn |
|---|---|---|
| MCP endpoint | `http://10.20.0.226:8787/mcp`, `"type": "http"` | `~/.claude.json` → `mcpServers.mindforge` |
| Xác thực MCP | `Authorization: Bearer <token>` hoặc header `x-mcp-token` | lỗi `-32001 "Missing MCP token. Send it via Authorization: Bearer or x-mcp-token."` |
| Web UI | `https://10.20.0.226/` (chứng chỉ tự ký, cần `--ignore-https-errors`) | agent-browser |
| Trang login | `/login?next=...`, form Email + Password, link Sign Up | snapshot trang Sign In |
| Cổng 80 | Apache/2.4.58 (Ubuntu), không phải MindForge, `/workspace-a/...` trả 404 | header `Server` |

Kiểm tra kết nối: `get_my_tasks` trả `{"tasks":[]}`.

## 2. Stack đã kiểm chứng

| Lớp | Kết luận | Bằng chứng |
|---|---|---|
| Reverse proxy | Caddy | header `Via: 1.1 Caddy` ở mọi response cổng 8787 |
| MCP server | TypeScript SDK chính thức `@modelcontextprotocol/sdk`, transport Streamable HTTP | chuỗi lỗi khớp từng chữ với SDK 1.27.1: `"Not Acceptable: Client must accept both application/json and text/event-stream"` (`dist/cjs/server/webStandardStreamableHttp.js:383`), `"Bad Request: Server not initialized"` (`:596`) |
| MCP serverInfo | `{"name":"mindforge","version":"0.1.0"}`, protocol `2025-06-18`, `tools.listChanged: true` | response `initialize` |
| Phần tự viết quanh SDK | tự parse body (`-32700 "Request body is not valid JSON"`, SDK gốc trả `Parse error: Invalid JSON`), middleware token riêng (`-32001`) | so với SDK `:405` |
| Frontend | Next.js App Router | 40 script `/_next/static/chunks/`, có `main-app-*.js`, `app/global-error-*.js` |
| Đồ thị | React Flow (xyflow) | phần tử `.react-flow` class `react-flow !bg-paper map-canvas dark` |
| UI kit | shadcn/ui + Radix + Tailwind + lucide icon | `data-sidebar`, id `radix-*`, hint `icon:lucide-*` |

**Chưa kiểm chứng:** runtime (Node/Bun/Deno), HTTP framework, database, cách tìm theo nghĩa, repo source.

## 3. Mô hình sản phẩm

MindForge là SaaS nhiều tenant:
- Workspace → Project. Vai trò thành viên (ví dụ `Editor`).
- Trang `Plan & usage` (`/workspace-a/plan`): gói `Free`. Hạn mức: Active projects 1/2, Members 22/3 (Limit reached), MCP calls/month 50/1,000, System LLM runs/month 1/50, File storage 0 GB/1 GB.
- Ghi chú trên trang: "MCP calls and system LLM runs reset on the first day of each month (UTC). AI with the project's own LLM does not count."
- Khẩu hiệu login: "Write structured design once. Confirmed, probable or assumed — the design says which, so nobody has to guess. Neither do AI agents."

## 4. Web UI — từng trang

Khung chung: sidebar icon (Projects, Documents, Screens, System Map, Tasks), breadcrumb `Workspace A > JGT > …`, nút `AI`, `Notifications`, `Language`, `Appearance`, menu user, `Quick search` (document, screen, task).

| Trang | URL | Nội dung |
|---|---|---|
| Projects | `/projects` | ô tìm, nút `Plan & usage`, thẻ project (tên, workspace, vai trò, mô tả, ngày tạo) |
| Documents | `/{ws}/{project}/documents` | lọc title/code, `All types`, `Work left`, `Active (274)`. Nút `Import`, `New Page`, `Archive`. Cột `Code`, `Document`, `Release`, `Updated`, `Creator`. Loại `Design doc` / `Common`. Release: `v5`, `v1 · edited`, `Not released` |
| Chi tiết tài liệu | `/{ws}/{project}/documents/{uuid}` | header `Version history`, `Evidence`, `Comments`, `AI`, `Document actions`, `Focus mode`, `New task`. Nội dung markdown, section theo heading (ví dụ `KEEP` / `UPDATE` / `NEW` / `Xác nhận` / `Còn chờ`), outline bên phải, link nguồn tham chiếu |
| Screens | `/{ws}/{project}/screens` | lọc `All types`, `All groups`, `224 screens`. Nút `Import CSV`, `New screen`. Dòng: checkbox, mã + tên, mô tả, nhóm module, loại (`Detail`/`List`/`Report`), trạng thái (`In use`/`Deprecated`) |
| Chi tiết màn | `/{ws}/{project}/screens/{uuid}` | mô tả. Khung UI (`Add UI`: ảnh hoặc Figma link). Panel `Context`: Tasks, Documents (`Attach document`/`Detach`), Sub-screens. `Comments` có cờ `Needs a decision`. Header `Edit screen`, `Mark as no longer used`, `Add sub-screen`, `New task` |
| System Map | `/{ws}/{project}/map` | canvas React Flow nhóm theo module (ví dụ `CA30_受注管理`). Node: tên + `mã · LOẠI` + nhãn `Entry`. Toolbar `Search screens…`, `Filter`, `Descriptions`, `Arrange`, `Hidden: 8 deprecated`. Số liệu `216/224 screens · 131 transitions`, `100% knowledge coverage`. Banner `Since your last review: … changed` + `Mark reviewed`. Header `AI`, `Edit`, `Export PNG`. Zoom + fit |
| Tasks | `/{ws}/{project}/tasks` | `List` / `Timeline`, `New task`. Cột `Code`, `Intent`, `Next step`, `Assignee`, `Status`, `Due`, `Covers`, `Issue`, `Updated` |
| Plan & usage | `/{ws}/plan` | xem §3 |

## 5. MCP — 22 tool

Instructions của server: đọc hai bước, `map_*` cho bản đồ ngắn, `spec_*` cho text chính xác. Agent chỉ thấy tài liệu đã release và màn ACTIVE. Làm task: `get_my_tasks` → `start_work` → theo `workflow` và `gate.next`.

### A. Kho tài liệu
| Tool | Tham số | Trả về / luật |
|---|---|---|
| `map_document` | `documentCode` | outline (`anchor`, kích thước), COMMON được cite, màn liên quan, `related` kèm `reasons` (cite, cùng object, cùng màn, graph link, bản mới hơn) |
| `spec_document` | `documentCode`, `section?` | markdown của release. Tài liệu chưa release: chỉ metadata. `tooLarge`, `changed: true` khi draft lệch release, `imageCount` |
| `search_documents` | `queries[1..8]`, `documentCodes?`, `limit≤30`, `maxChars≤24000` | passage + `why`, `alsoIn`, `parents`, `conflicts`, `expansions`, `coverage.thin`, `meaningOnly`, `askPerson`, `unreleased`, `selection.documents` |
| `find_document_conflicts` | `documentCode?`, `limit`, `offset` | `kind: value` (cùng chữ, khác số/ngày), `kind: table` (dòng bảng khác một ô). `newer`, `supersedes` |
| `document_images` | `documentCode`, `section?`, `image?` | ảnh theo thứ tự đọc kèm caption, `omitted` |

### B. Màn + đồ thị
| Tool | Tham số | Trả về |
|---|---|---|
| `list_screens` | `changedSince?`, `limit≤500`, `offset` | code, name, type |
| `map_screen` | `screenCode` | tài liệu mô tả màn, transition vào/ra |
| `spec_screen` | `screenCode` | mô tả, `uiLink` / `uiImageCount`, tài liệu, transition |
| `map_system` | — | mọi màn (code, name, type, parent), transition (from, to, trigger, condition, kind, role MAIN/SIDE), `deprecated_screens`, `hidden_transitions` |
| `map_impact` | `code` | tài liệu + màn bị ảnh hưởng theo `byType`, xếp hạng `r` 0..1, `chokepoints`, `hidden` |
| `screen_images` | `screenCode`, `image?` (1..5) | ảnh UI |

### C. Luồng task có gate
| Tool | Tham số | Luật |
|---|---|---|
| `get_my_tasks` | — | task chưa xong: intent, scopes, execution, `needsReview`, `waitingForDocument`, `nextStep.actor`, `blockedBy`. Sắp xếp theo phụ thuộc |
| `get_task` | `taskCode` | chỉ đọc: intent, scopes, assignee, findings + answers |
| `start_work` | `taskCode`, `section?`, `scopeTargetId?` | `ready: false` khi `blockedBy`, `unreleasedDocuments`, `changedScopes`. `ready: true`: gói việc tại baseline release (documents, outline + hash, commons, screens, findings, history, branches, gate, workflow, `harnessVersion`) |
| `submit_plan` | `taskCode`, `summary`, `willDo[]`, `wontDo[]`, `specRefs[]`, `risk` LOW/MEDIUM/HIGH, `harnessVersion`, `files?`, `checks?`, `questions?`, `reviewed?` (lens) | trùng plan → `duplicate: true`. Plan đổi → cần duyệt lại. `assessedRisk ≥ risk`. `autoApproved` khi đủ điều kiện (cần `files`) |
| `approve_plan` | `taskCode`, `planId`, `note?` | chỉ khi người dùng đã thấy plan và nói Yes. Chỉ với `gate.policy` ASSIGNEE. `alreadyDecided` nếu đã duyệt trên web |
| `get_gate` | `taskCode` | state, plan mới nhất + decision, evidence, `next` |
| `submit_evidence` | `taskCode`, `planId`, `commitSha`, `coverage[]` (section, DONE/PARTIAL/NOT_DONE, proof), `checks?` (name, command, exitCode, excerpt), `commits?`, `outsideFiles?` | `outsideFiles` khác rỗng → phải nộp plan mới |
| `report_review` | `taskCode`, `reviewUrls[1..20]`, `note?` | task → IN_REVIEW. Link phải thuộc code host của project. Server so link với evidence. Merge xong task tự đóng |
| `report_result` | `taskCode`, `summary`, `noMrReason?` | task không có MR (phân tích, nghiên cứu) → IN_REVIEW |

### D. Phản hồi + hướng dẫn
| Tool | Tham số | Luật |
|---|---|---|
| `propose_finding` | `taskCode`, `section`, `kind` MISSING/WRONG/CONFLICT, `description`, `options[1..4]`, `quote?`, `against?`, `evidence?`, `documentId?` | dev không sửa tài liệu. BA sửa + release hoặc từ chối. Release đổi section đó → finding đóng, task chuyển sang release mới |
| `get_guide` | `topic`: workflow, plan, evidence, finding, review, skill, overview, lens-boundary, lens-concurrency, lens-data-change, lens-load, lens-security, lens-stack | text hướng dẫn |

## 6. Mô hình dữ liệu suy ra

| Entity | Trường chính |
|---|---|
| Workspace, Project | name, description, members + role |
| Document | code, title, type (Design doc/Common), status (Active/Archived), creator, updatedAt |
| DocumentRelease | version, snapshot nội dung, hash từng section |
| Section | anchor, title, level, size |
| DocumentLink | from, to, reason (cites, mentions, same screen, supersedes) |
| Screen | code, name, type, group, status (In use/Deprecated), parent, UI image/Figma link |
| Transition | from, to, trigger, condition, kind, role (MAIN/SIDE) |
| Task | code, intent, scopes, assignee, status, due, issue, baseline release, blockedBy |
| Plan | summary, willDo, wontDo, specRefs, files, checks, risk, questions, lenses, decision |
| Evidence | commitSha, coverage, checks, outsideFiles |
| Finding | kind, section, quote, options, answer, status |
| Comment | body, needsDecision |

Máy trạng thái task:

```
OPEN → IN_PROGRESS (start_work)
     → plan PENDING (submit_plan) → APPROVED (approve_plan | autoApproved)
     → evidence (submit_evidence)
     → IN_REVIEW (report_review | report_result)
     → DONE (merge / người phụ trách xác nhận) | trả lại
Chặn: blockedBy chưa xong · tài liệu chưa release · scope có release mới · outsideFiles ≠ ∅ · finding đang chờ
```

## 7. Phần phải tự thiết kế (không có source)

- Thuật toán `find_document_conflicts` (chuẩn hoá số/ngày rồi so câu, so dòng bảng lệch một ô).
- Xếp hạng `r` và `chokepoints` của `map_impact`.
- Công thức `assessedRisk` và điều kiện auto-approve.
- `coverage.thin`, `expansions`, tìm theo nghĩa của `search_documents`.
- Text các guide và instructions: tự viết, không chép nội dung của MindForge.

## 8. Kế hoạch bản cá nhân

Đã chốt: khối A + C trước, chỉ full-text search, project ở `D:\code\mindforge-personal`.

- Node 24 + TypeScript (chạy `.ts` trực tiếp), `node:sqlite` với FTS5 trigram (đã kiểm chứng: substring tiếng Nhật hit đúng, negative control không hit), `@modelcontextprotocol/sdk@1.27.1`, `zod@3.25.76`.
- Backend (`server/`): một core service (`src/core/`), ba lối vào: MCP server (stdio, `src/mcp/main.ts`), CLI (`src/cli/main.ts`), REST API (Hono, `src/api/main.ts`, port `MF_PORT` hoặc 8787).
- Frontend (`web/`): Next.js 16 App Router, server component + server actions, gọi REST API qua `lib/api.ts`. Hai package độc lập — FE không import code BE, giao tiếp duy nhất qua HTTP.
- Tài liệu là file `.md`; draft đọc trực tiếp từ file nguồn, release = snapshot bất biến vào SQLite (version, nội dung, hash section).
- Sau này: khối B (màn + đồ thị) — React Flow trong `web/`, endpoint mới trong `server/src/api/`.
- Test: `server/test/smoke.ts` gọi tool qua MCP client thật + CLI spawn thật + REST API spawn thật, kết quả parse qua zod schema ở boundary.

Trạng thái 2026-11-27 (sau tách FE/BE): backend ở `server/`, frontend Next.js ở `web/` (trang Overview/Documents/Tasks/Findings/Conflicts/Search, server actions cho release/approve/reject/rebase/done/answer). Kiểm chứng: `server` tsc sạch + smoke 47/47; `web` tsc sạch + `next build` xanh 9 route; verify runtime bằng trình duyệt thật: bấm Approve trên UI duyệt plan qua REST API, trang document render markdown, đã sửa bug JSX render số 0.

Quyết định thiết kế riêng của bản personal (khác/chưa có ở MindForge gốc):
- Đơn người dùng: không workspace/project/member/plan, không xác thực; DB mặc định `~/.mindforge/mindforge.db`, đổi bằng `MF_DB`.
- `assessedRisk`: heuristic xác định — thiếu `files` hoặc `specRefs` không phủ scope ⇒ ít nhất MEDIUM; auto-approve chỉ khi policy `assignee` + assessed LOW + có `files`.
- `search_documents`: chỉ full-text trigram; `thin` = query không có hit; không có `expansions`, `askPerson` (chưa có khái niệm người).
- `document_images`: trả danh sách ảnh kèm path đã resolve; base64 chỉ khi chọn một ảnh. Chưa trả binary content chuẩn MCP.
- `changedScopes` sửa bằng `task rebase` trên CLI sau khi người dùng xem diff; release mới cũng tự rebase task có finding bị đóng (theo hành vi gốc đã khảo sát).

## 9. Repo công khai tương tự (chưa đọc kỹ)

- Luồng plan → duyệt → evidence: [spec-tools-mcp](https://github.com/blue03183/spec-tools-mcp), [dev-spec-driven](https://github.com/linofcp007/dev-spec-driven), [spec-workflow-mcp](https://github.com/madmatt112/spec-workflow-mcp), [specky](https://github.com/paulasilvatech/specky).
- Phân việc + review: [maidan](https://glama.ai/mcp/servers/david-engelmann/maidan/tools/submit_plan), [taskqueue-mcp](https://github.com/chriscarrollsmith/taskqueue-mcp), [plan-mode-mcp](https://glama.ai/mcp/servers/billy12151/plan-mode-mcp).
- Kho tài liệu: [shivam0912/mcp-server](https://github.com/shivam0912/mcp-server) (TS SDK + SQLite), [mcp-documentation-server](https://github.com/andrea9293/mcp-documentation-server), [KnowledgeMCP](https://github.com/Tejasainadhreddy/KnowledgeMCP).
- Danh sách tổng hợp: [awesome-spec-driven-development](https://github.com/aazh2026/awesome-spec-driven-development).
