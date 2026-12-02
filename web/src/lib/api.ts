// api.ts — fetch wrapper tới REST API của server. Chỉ chạy phía server (server components/actions).
// Base URL: MF_API hoặc http://localhost:8787.
import { cookies } from "next/headers";

const BASE = process.env.MF_API ?? "http://localhost:8787";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (!headers.has("authorization")) {
    try {
      const store = await cookies();
      const token = store.get("mf_session")?.value;
      if (token) headers.set("authorization", `Bearer ${token}`);
    } catch {
      // ignore outside request context
    }
  }
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body && typeof body.error === "string"
        ? body.error
        : `api ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return body as T;
}

export type Role = "admin" | "ba" | "reviewer" | "dev" | "viewer";

export type Permission =
  | "read"
  | "doc:write"
  | "screen:write"
  | "task:create"
  | "task:work"
  | "task:review"
  | "task:rebase"
  | "finding:propose"
  | "finding:decide"
  | "user:manage";

export interface UserView {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  token: string;
  expiresAt: string;
  user: UserView;
}

export interface ApiTokenView {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiTokenView extends ApiTokenView {
  token: string;
}

export interface DocRow {
  id: string;
  code: string;
  title: string;
  type: "design" | "common";
  status: string;
  source_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface OutlineSection {
  anchor: string;
  title: string;
  level: number;
  size: number;
  hash: string;
}

export interface DocMap {
  code: string;
  title: string;
  type: string;
  released: boolean;
  release?: number;
  edited?: boolean | null;
  outline?: OutlineSection[];
  cites?: string[];
  citedBy?: string[];
  note?: string;
}

export interface SpecView {
  code: string;
  title: string;
  released: boolean;
  release?: number;
  changed?: boolean;
  markdown?: string;
  section?: string;
  sectionTitle?: string;
  tooLarge?: boolean;
  outline?: { anchor: string; title: string; size: number }[];
  note?: string;
}

export interface TaskView {
  code: string;
  intent: string;
  status: string;
  assignee: string | null;
  due: string | null;
  scopes: { kind: string; target_code: string }[];
  nextStep: { actor: string; action: string; detail: string };
  blockedBy: { code: string; status: string }[];
  unreleasedDocuments: string[];
  changedScopes: { documentCode: string; baseline: number | null; latest: number }[];
  openFindings: number;
}

export interface PlanPayload {
  summary: string;
  willDo: string[];
  wontDo: string[];
  specRefs: string[];
  files?: string[];
  checks?: { name: string; command: string }[];
  questions?: string[];
}

export interface GateView {
  taskCode: string;
  taskStatus: string;
  gatePolicy: string;
  plan: {
    id: number;
    status: string;
    risk: string;
    assessedRisk: string;
    payload: PlanPayload;
    decidedBy: string | null;
    decisionNote: string | null;
  } | null;
  evidenceCount: number;
  next: { actor: string; action: string; detail: string };
}

export interface FindingRow {
  id: number;
  taskCode: string;
  documentCode: string | null;
  section: string;
  kind: string;
  description: string;
  options: string[];
  quote: string | null;
  status: string;
  answer: string | null;
  createdAt: string;
}

export interface Conflict {
  kind: string;
  note: string;
  occurrences?: { documentCode: string; release: number; sentence: string }[];
  rows?: { documentCode: string; release: number; cells: string[] }[];
  cellIndex?: number;
  newer?: string;
}

export interface ConflictReport {
  total: number;
  offset: number;
  conflicts: Conflict[];
}

export interface SearchPassage {
  documentCode: string;
  documentTitle: string | null;
  anchor: string;
  sectionTitle: string;
  why: string;
  text: string;
  truncated: boolean;
}

export interface SearchResult {
  passages: SearchPassage[];
  coverage: { thin: string[]; meaningOnly?: boolean; note?: string };
}

export const api = {
  documents: () => request<DocRow[]>("/api/documents"),
  documentMap: (code: string) => request<DocMap>(`/api/documents/${encodeURIComponent(code)}/map`),
  documentSpec: (code: string, section?: string) =>
    request<SpecView>(
      `/api/documents/${encodeURIComponent(code)}/spec${section ? `?section=${encodeURIComponent(section)}` : ""}`,
    ),
  tasks: () => request<TaskView[]>("/api/tasks"),
  task: (code: string) => request<TaskView>(`/api/tasks/${encodeURIComponent(code)}`),
  gate: (code: string) => request<GateView>(`/api/tasks/${encodeURIComponent(code)}/gate`),
  findings: (status?: string) =>
    request<FindingRow[]>(`/api/findings${status ? `?status=${status}` : ""}`),
  conflicts: () => request<ConflictReport>("/api/conflicts"),
  search: (queries: string[]) =>
    request<SearchResult>("/api/search", {
      method: "POST",
      body: JSON.stringify({ queries }),
    }),

  // mutations — gọi từ server actions
  releaseDocument: (code: string) =>
    request(`/api/documents/${encodeURIComponent(code)}/release`, { method: "POST" }),
  approvePlan: (taskCode: string, planId: number, note?: string) =>
    request(`/api/tasks/${encodeURIComponent(taskCode)}/plans/${planId}/approve`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }),
  rejectPlan: (taskCode: string, planId: number, note?: string) =>
    request(`/api/tasks/${encodeURIComponent(taskCode)}/plans/${planId}/reject`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }),
  rebaseTask: (code: string) =>
    request(`/api/tasks/${encodeURIComponent(code)}/rebase`, { method: "POST" }),
  doneTask: (code: string) =>
    request(`/api/tasks/${encodeURIComponent(code)}/done`, { method: "POST" }),
  reopenTask: (code: string) =>
    request(`/api/tasks/${encodeURIComponent(code)}/reopen`, { method: "POST" }),
  createTask: (body: {
    intent: string;
    scopeDocuments?: string[];
    gatePolicy?: string;
    assignee?: string;
  }) => request(`/api/tasks`, { method: "POST", body: JSON.stringify(body) }),
  answerFinding: (id: number, answer: string) =>
    request(`/api/findings/${id}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  rejectFinding: (id: number, note?: string) =>
    request(`/api/findings/${id}/reject`, { method: "POST", body: JSON.stringify({ note }) }),

  // screens (khối B)
  screens: (filter: { group?: string; type?: string; status?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.group) params.set("group", filter.group);
    if (filter.type) params.set("type", filter.type);
    if (filter.status) params.set("status", filter.status);
    const qs = params.toString();
    return request<ScreenRow[]>(`/api/screens${qs ? `?${qs}` : ""}`);
  },
  screenSpec: (code: string) => request<ScreenSpec>(`/api/screens/${encodeURIComponent(code)}`),
  systemMap: () => request<SystemMap>("/api/screens/map"),
  screenImpact: (code: string) => request<ScreenImpact>(`/api/screens/${encodeURIComponent(code)}/impact`),
  upsertScreen: (body: {
    code: string;
    name: string;
    type?: string;
    module?: string;
    description?: string;
    parentCode?: string | null;
    uiLink?: string;
    isEntry?: boolean;
  }) => request(`/api/screens`, { method: "POST", body: JSON.stringify(body) }),
  deprecateScreen: (code: string) =>
    request(`/api/screens/${encodeURIComponent(code)}/deprecate`, { method: "POST" }),
  linkScreenDocument: (code: string, documentCode: string) =>
    request(`/api/screens/${encodeURIComponent(code)}/documents`, {
      method: "POST",
      body: JSON.stringify({ documentCode }),
    }),
  unlinkScreenDocument: (code: string, documentCode: string) =>
    request(`/api/screens/${encodeURIComponent(code)}/documents/detach`, {
      method: "POST",
      body: JSON.stringify({ documentCode }),
    }),
  addTransition: (body: {
    fromScreen: string;
    toScreen: string;
    trigger?: string;
    condition?: string;
    role?: "main" | "side";
  }) => request(`/api/screens/transitions`, { method: "POST", body: JSON.stringify(body) }),

  // auth & users
  register: (body: { email: string; name: string; password: string }) =>
    request<AuthResponse>("/api/auth/register", { method: "POST", body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<AuthResponse>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  me: () => request<{ user: UserView }>("/api/auth/me"),
  tokens: () => request<ApiTokenView[]>("/api/auth/tokens"),
  createToken: (name: string) =>
    request<CreatedApiTokenView>("/api/auth/tokens", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  revokeToken: (id: string) =>
    request<ApiTokenView>(`/api/auth/tokens/${encodeURIComponent(id)}/revoke`, { method: "POST" }),
  users: () => request<UserView[]>("/api/users"),
  createUser: (body: { email: string; name: string; password: string; role: Role }) =>
    request<UserView>("/api/users", { method: "POST", body: JSON.stringify(body) }),
  updateUserRole: (id: string, role: Role) =>
    request<UserView>(`/api/users/${encodeURIComponent(id)}/role`, {
      method: "POST",
      body: JSON.stringify({ role }),
    }),
  updateUserStatus: (id: string, isActive: boolean) =>
    request<UserView>(`/api/users/${encodeURIComponent(id)}/status`, {
      method: "POST",
      body: JSON.stringify({ isActive }),
    }),
};
export interface ScreenRow {
  id: string;
  code: string;
  name: string;
  type: "detail" | "list" | "report" | "input";
  module: string | null;
  description: string | null;
  status: "active" | "deprecated";
  ui_link: string | null;
  is_entry: boolean;
  updated_at: string;
}

export interface ScreenTransition {
  id: number;
  from_screen: string;
  to_screen: string;
  trigger: string | null;
  condition: string | null;
  kind: string | null;
  role: string;
}

export interface ScreenSpec {
  code: string;
  name: string;
  type: string;
  module: string | null;
  status: string;
  description: string | null;
  uiLink: string | null;
  documents: { document_code: string; title: string; release: number | null }[];
  transitions: ScreenTransition[];
}

export interface SystemMapNode {
  code: string;
  name: string;
  type: string;
  status: string;
  isEntry: boolean;
}

export interface SystemMap {
  modules: { name: string; screens: SystemMapNode[] }[];
  edges: { from: string; to: string; trigger: string | null; role: string }[];
  stats: { screens: number; transitions: number; deprecated: number };
}

export interface ScreenImpact {
  root: string;
  impacted: { code: string; depth: number }[];
  checkpoints: string[];
  stats: { impactedCount: number };
}
