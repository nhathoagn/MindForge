// api.ts — fetch wrapper tới REST API của server. Chỉ chạy phía server (server components/actions).
// Base URL: MF_API hoặc http://localhost:8787.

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
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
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
};
