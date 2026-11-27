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

Trạng thái 2026-11-27 (rewrite NestJS+Postgres, xong khối A+B+C+D): backend `server/` chuyển sang NestJS DI + PostgreSQL (pg_trgm FTS), runner tsx (Node 24 không transform decorators; mọi inject phải @Inject tường minh vì esbuild không emit paramtypes). Khối B xong: screens/transitions + 6 tool MCP (list/map/spec/map_system/map_impact/screen_images) + CLI CSV import + REST endpoints. Frontend `web/`: thêm trang Screens (list+detail) và System Map (SVG pan/zoom tự viết, click node navigate). Kiểm chứng: `server` tsc sạch + smoke 55/55 (Postgres thật, database riêng mỗi lần chạy); `web` tsc sạch + next build xanh 11 route; verify runtime bằng trình duyệt: map render module/edge/label, click node điều hướng, form thêm transition qua server action, deprecate end-to-end.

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

## 10. Khảo sát UI chi tiết (2026-11-27, tài khoản hoangnn@jgt.demo)

Dạo trực tiếp web UI đã đăng nhập. Mục tiêu: cách design các thành phần trong một màn hình + list chức năng đầy đủ + kiểm chứng luồng task end-to-end bằng một task thử nghiệm (TASK-001).

### 10.1. Pattern design chung trong một màn hình

**Khung trang (app shell):**
- Sidebar icon thu nhỏ bên trái (floating, collapsible): 5 icon theo thứ tự Projects / Documents / Screens / System Map / Tasks; icon trang hiện tại có nền sáng (active state). Không có label text.
- Header: nút Toggle Sidebar → cụm avatar thành viên workspace (HO, JO) → breadcrumb `Workspace A > JGT > <Trang> [> <Chi tiết>]`; chip phụ ngay sau tiêu đề breadcrumb thể hiện loại + trạng thái đối tượng (`Design doc`, `In use`, `Detail`).
- Cụm action phải header thay đổi theo loại trang (icon-only, có tooltip aria-label). Cố định ở cuối: Notifications, Language, Appearance (dark/light), avatar user.
- Quick search: input ở đầu trang list với phím tắt `/`; gõ là lọc trực tiếp danh sách (không mở overlay).
- Toàn bộ UI dark theme, shadcn/ui + Radix + lucide icon.

**Trang danh sách (Documents/Screens/Tasks) cùng một khuôn:**
1. Thanh toolbar: search input (rộng, bên trái) → các dropdown lọc (Select nhỏ) → nút secondary (Import/Import CSV) → nút primary trắng (`New Page`/`New screen`/`New task`, có icon `+`).
2. Bảng trong card bo góc, header cột có mũi tên sort ở mọi cột. Hàng hover mới lộ action phụ (ví dụ icon thùng rác archive ở Documents).
3. Footer phân trang: `1–10 of 274` + `Rows per page` + `1 / 28` + 4 nút first/prev/next/last.
4. Ý nghĩa cột: mã định danh mono màu muted; tên đậm + dòng phụ mờ (loại, alias trích trong nội dung); cột trạng thái dùng icon tick xanh (released: `v2` xanh mint) vs icon tròn mờ (`Not released`); người tạo là avatar tròn initials; ngày dạng `Nov 27, 2026`.
5. Trạng thái rỗng: một dòng text mờ giữa bảng (`No tasks yet. Create one with "New task".`).

**Trang chi tiết — hai mô hình khác nhau:**
- Document detail: nội dung là editor WYSIWYG inline (Slate — `data-slate-node`), chỉnh trực tiếp trên trang; có drag handle 6 chấm bên trái heading; spellcheck underline đỏ; title lớn trên cùng + dòng collapsible `Design doc v2`; sidebar mini-outline cạnh phải (tick dọc). Action header: Version history, Evidence, Comments, AI assistant (⌘J), New task (búa), Document actions (⋯: Copy link / Copy content / Duplicate / Small text / Full width / Paper color / Export / Move to archive), Help, Focus mode.
- Screen detail: hai cột — trái là mô tả + khung UI lớn bo góc (trống: `No UI attached yet — add an image or a Figma link` + nút `Add UI`); phải panel `Context`: Tasks, Documents (card doc có nút ✕ detach + nút `Attach document`), Sub-screens, dưới cùng Comments (textarea + checkbox `Needs a decision` + nút Comment). Action header: AI, New task, Add sub-screen, Edit screen, Mark as no longer used, Help, Focus mode.

**System Map:** canvas React Flow full-width; toolbar overlay nổi trên canvas: search, Filter, Descriptions, Arrange, text `Hidden: 8 deprecated`, số liệu `216/224 screens · 131 transitions` + `100% knowledge coverage` bên phải. Node nhóm theo module, node con: tên + `mã · LOẠI` + chip `Entry`/`Changed`. Control zoom +/−/fit góc trái dưới. Banner pill nổi giữa dưới: `Since your last review: 1 screens · 0 transitions changed` + nút `Mark reviewed`.

**Dialog/modal pattern (Radix, căn giữa, nền mờ):** tiêu đề + một câu mô tả mờ → form dọc, label ngoài input → nút Cancel (ghost) + action chính (trắng) góc phải dưới. Task detail cũng là dialog modal trên trang list (không phải route riêng): đầu là `CODE · ● Status` + tên + intent; trái là History/Plan/Evidence/Waits for; phải là metadata 2 cột nhãn-giá trị (Assignee, Start/Due date, Issue, Created, Covers); chân là một câu quy tắc (`Nobody started it yet…`, `The creator or an owner closes a task.`) + cụm nút hành động theo state.

**Xác nhận destructive/quan trọng:** dialog lồng hiện checklist điều kiện (bullet xanh = đạt, bullet vàng = cảnh báo) + textarea bắt buộc điền lý do + Back / Yes, close as done. Không xóa cứng bất cứ thứ gì: documents thì `Move to archive`, screens thì `Mark as no longer used`, task thì `Cancel task`/`Close as done`.

**Phản hồi trạng thái:** chip/biểu tượng nhất quán — tròn màu theo trạng thái (xám Open, xanh dương In progress, vàng Waiting for review, xanh lá Done); `Next step` luôn viết theo vai: `You: start the work` / `You: continue the work` / `You: review the result` / `Nothing more`.

### 10.2. List chức năng đầy đủ

**Tài khoản & workspace**
- Đăng nhập/đăng ký email+password; user menu; Language; Appearance; Notifications.
- Projects list (search, card project: avatar initials, vai trò, mô tả, ngày tạo); Plan & usage (bảng limit/used, cảnh báo đỏ khi chạm hạn mức).

**Documents**
- List: search title/code (`/`), lọc type, lọc `Work left`, lọc trạng thái Active/Archive; sort từng cột; phân trang; import; tạo New Page; archive (hover row).
- Detail: editor WYSIWYG; version history; evidence; comments; AI panel (⌘J) với câu gợi ý sẵn + ô chat + expand; new task gắn doc; document actions (copy link/content, duplicate, small text, full width, paper color, export, archive); focus mode; help; mini-outline; release/versioning (v2, v6…).

**Screens**
- List: search, lọc type (Detail/List/Report/Input), lọc group module, checkbox multi-select, Import CSV, New screen.
- Detail: mô tả, khung UI (ảnh/Figma link), attach/detach documents, sub-screens, comments + `Needs a decision`, add sub-screen, edit screen, mark as no longer used (deprecated), new task gắn screen.

**System Map**
- Đồ thị màn theo module, transition có direction; search screens, filter, bật/tắt descriptions, arrange (auto-layout), ẩn deprecated; zoom/pan/fit; export PNG; edit; knowledge coverage %; review tracking (`Since your last review` + Mark reviewed).

**Tasks (web)**
- List/Timeline; search code/intent/scope/person; sort; New task (intent, name, chọn documents bắt buộc ≥1, screens/tables optional, assignee, start/due date).
- Task dialog: start work, edit, cancel (khi chưa start); sau start: plan&evidence panel hiển thị plan r1 (summary, will/won't, risk + assessedRisk + risk reasons, based-on-sections), Reject/Approve plan ngay trên web; evidence hiển thị commits + coverage từng section (Done/Partial + proof); report result; send back; mark done với checklist + lý do bắt buộc; follow-up task sau khi done; history đầy đủ mọi bước kèm ai làm + lúc nào.

**MCP (agent)**: 22 tool như §5 — đọc tài liệu/màn/đồ thị 2 lớp map/spec, search, conflicts, impact, và toàn bộ gate workflow.

### 10.3. Kiểm chứng luồng task end-to-end (TASK-001, đã chạy thật)

```
New task (web) → Open · "You: start the work"
  Start (web)  → In progress · gate NEEDS_PLAN (MCP start_work ready:true, policy ASSIGNEE)
  submit_plan (MCP) → PLAN_SUBMITTED · autoApproved:false · assessedRisk MEDIUM
    (risk lên MEDIUM vì files `none/**` bị coi là covers whole repository — pattern files phải là folder thật)
  Approve plan (web, nút trong dialog) → APPROVED · decisionChannel WEB
  submit_evidence (MCP: commitSha + coverage DONE/section + checks) → EVIDENCE_SUBMITTED
  report_result (MCP, noMrReason) → IN_REVIEW · web "Waiting for review · You: review the result"
  Mark done (web) → checklist điều kiện + lý do → Done · "Nothing more" · chỉ còn nút Follow-up task
```

Quan sát quan trọng:
- `wontDo` của submit_plan là `[{item, reason}]`, `specRefs[].section` là anchor trong outline của start_work; `harnessVersion` bắt buộc khớp.
- approve_plan có thể làm trên web (web decision) hoặc MCP (cần người thật xác nhận).
- Close-as-done có cảnh báo vàng khi plan khai files nhưng không có merge request — không chặn, nhưng bắt điền lý do.

### 10.4. Về việc xóa task

**MindForge không có khái niệm xóa task** — cả web UI lẫn 22 tool MCP đều không có delete. Cách duy nhất là `Cancel task` trước khi start (trạng thái huỷ, vẫn nằm trong list); task đã start/done không thể loại khỏi hệ thống. TASK-001 thử nghiệm được đóng ở trạng thái **Done** với intent và lý do đóng ghi rõ "task khảo sát thử nghiệm, sẽ xóa sau" trong chính nội dung của nó. Đây là quyết định thiết kế cần cân nhắc cho bản personal: giữ audit trail bất biến (như gốc) hay thêm xóa cứng cho task rác.

## 11. So sánh với bản personal (2026-11-27)

Đối chiếu UI gốc đã khảo sát (§10) với `D:\code\mindforge-personal` hiện tại.

**Đã ngang hoặc đủ dùng:**
- MCP: đủ 22 tool gốc, thêm `release_document` (23). REST API đủ endpoint cho mọi thao tác hiện có.
- Tasks: máy trạng thái + gate đầy đủ qua REST/MCP; web đã có approve/reject plan, rebase khi scope đổi, done/reopen.
- Screens: filter module/type/status, upsert form, detail có transitions + impact + link/detach document + deprecate; CSV import (CLI).
- Map: render node/edge/label, pan/zoom/click navigate, form thêm transition, legend.
- Riêng có mà gốc không làm trên UI: trang Findings (answer/reject), trang Conflicts, trang Search full-text.

**Thiếu — nên bổ sung theo độ ưu tiên:**

| Ưu tiên | Chức năng gốc còn thiếu | Hiện trạng personal |
|---|---|---|
| Cao | Import document từ web | chỉ CLI `doc import` |
| Cao | Task: hiển thị evidence đã nộp (commits, coverage từng section + proof, checks) trên trang chi tiết | chỉ có số lượng `evidenceCount` |
| Cao | Task: history đầy đủ (ai, lúc nào, bước nào) | không có — bảng event chưa expose ra UI |
| Cao | Edit metadata document/screens/task từ web (title, mô tả, assignee, due) | không có form edit; task không sửa được sau khi tạo |
| Trung | Documents: search/sort/phân trang/lọc trạng thái (`Work left`) | bảng tĩnh, không lọc |
| Trung | Release flow giàu thông tin: version history, diff giữa hai release, badge `edited since release` có so sánh | có badge edited nhưng không xem diff/history |
| Trung | Close-as-done có checklist điều kiện + lý do bắt buộc | một nút `Close task (done)` không xác nhận |
| Trung | Task: assignee/due date khi tạo; blockedBy (`Waits for`); cancel task; follow-up task | tạo chỉ có intent + gate + scopes; không cancel/blockedBy/follow-up |
| Trung | Screen: khung ảnh UI / Figma link, comments `Needs a decision`, sub-screens | có uiLink dạng text; không comments/sub-screens |
| Trung | Map: toolbar search/filter/arrange/descriptions, banner `Since your last review` + Mark reviewed, export PNG, ẩn deprecated theo toggle | không có; deprecated hiển thị viền đứt cố định |
| Thấp | Quick search toàn cục (document/screen/task một ô) | có trang Search nhưng chỉ tài liệu, không gộp entity |
| Thấp | AI assistant panel + câu hỏi gợi ý | không có (bản personal có thể không cần — agent chính là AI) |
| Thấp | Dark theme hoàn chỉnh, breadcrumb, focus mode, notifications | UI tối giản server-rendered |

**Cố ý bỏ (thiết kế single-user, không cần đuổi theo):** workspace/project/member/role, Plan & usage, login/auth, news/issue tracker tích hợp, small text/paper color/full width (document cosmetics), export content, duplicate document.

**Lưu ý tương thích hành vi gốc đáng copy:**
- `assessedRisk` của gốc nâng risk khi `files` phủ cả repo — bản personal đã có heuristic riêng nhưng chưa có rule "covers whole repository".
- Gốc không cho xóa task — chỉ cancel/close; personal hiện cũng chưa có cancel. Chốt: giữ audit bất biến, thêm cancel trước-start thay vì delete.
- Web gốc render task detail dạng modal trên list; personal dùng route riêng `/tasks/[code]` — chấp nhận được cho bản đơn giản.
