// guides.ts — text hướng dẫn trả về qua get_guide. Viết riêng cho bản personal,
// ngắn gọn, một ý mỗi đoạn. Không sao chép tài liệu của bất kỳ hệ thống nào khác.

const GUIDES: Record<string, string> = {
  overview: `# Overview

This server stores design documents with immutable releases, and runs tasks through a gated workflow.

Agents only read released content. Draft files on disk are invisible until released.

Documents: import markdown files, release them, then reference them by code in tasks.

Tasks: every change to scoped documents goes through plan approval and evidence.`
,

  workflow: `# Workflow

1. get_my_tasks — see what is assigned, in dependency order.
2. start_work — loads the work package at the task's baseline release. If ready is false, fix the cause first: finish blocking tasks, release scoped documents, or rebase.
3. Read what you need: spec_document per section.
4. If the spec is missing, wrong, or conflicting: propose_finding. Never patch specs yourself.
5. submit_plan — say what you will do, will not do, which files you touch, which checks you run.
6. Wait for approval. get_gate tells you what happens next.
7. Implement. submit_evidence mapping each scoped section to DONE/PARTIAL/NOT_DONE with proof.
8. report_review with review links, or report_result when there is nothing to merge.

The reviewer closes the task.`
,

  plan: `# Plans

A plan is a contract before code. Include:

- summary: the change in a few sentences.
- willDo: concrete items you commit to.
- wontDo: what reviewers should not expect.
- specRefs: document sections the plan relies on.
- files: every file you expect to create or modify. Evidence outside this list is rejected.
- checks: commands you will run, so evidence can be compared against them.
- risk: your honest assessment. The server assesses its own risk; it never goes below yours.

Submitting the identical plan twice returns duplicate: true. A changed plan supersedes the old one and needs fresh approval.

Low-risk plans with a file list auto-approve when the task policy is assignee. Otherwise wait for the reviewer.`
,

  evidence: `# Evidence

Evidence proves the plan happened. Submit it after implementing.

- coverage: one entry per scoped section you touched — DONE, PARTIAL, or NOT_DONE — with proof (output, behavior, commit).
- checks: run the commands promised in the plan, report real exit codes and short excerpts.
- outsideFiles: declare any file you changed that the plan did not list. Declaring them rejects the evidence: the honest path is a new plan that covers them, approved again.

Evidence is append-only. Wrong evidence is corrected by new evidence, not by editing.`
,

  finding: `# Findings

Findings are how developers talk back to the spec without editing it.

Kinds:
- MISSING: the spec does not say something the implementation needs.
- WRONG: the spec says something incorrect.
- CONFLICT: two parts of the spec disagree.

Always include a quote when the text exists, and options when you can propose them. Options make answers fast.

The BA answers or rejects findings. When the document releases a new version that changes the cited section, the finding closes and the task moves to the new release.`
,

  review: `# Review

Work ends in review, not in "it compiles".

report_review: for changes with a merge request. Links must belong to the project's code host when one is configured.

report_result: for analysis, investigation, or any task with nothing to merge. The summary is the result — write it for the reviewer, not for yourself.

The reviewer inspects evidence against the plan and closes the task, or reopens it.`
,

  "lens-boundary": `# Lens: boundary

Ask: what enters and leaves the system at this boundary?

Check: input validation, encoding, time zones, units, error shape, partial failure.

Use this lens when the change touches an API, a file format, a queue message, or a shared database table.`
,

  "lens-concurrency": `# Lens: concurrency

Ask: what happens when two actors do this at once?

Check: shared mutable state, transactions, idempotency, ordering assumptions, retries.

Use this lens when the change writes shared state or consumes asynchronous work.`
,

  "lens-data-change": `# Lens: data change

Ask: what happens to data that already exists?

Check: migrations, backfills, default values for old rows, rollback behavior.

Use this lens when a schema, format, or meaning of a stored value changes.`
,

  "lens-load": `# Lens: load

Ask: what happens at ten times the volume?

Check: N+1 queries, unbounded reads, memory growth, timeouts.

Use this lens when the change adds a query, a loop over remote calls, or a scheduled job.`
,

  "lens-security": `# Lens: security

Ask: what can a hostile input or caller do here?

Check: injection, path traversal, secrets in logs, permission checks at the server side.

Use this lens for anything reachable from outside the process.`
,

  "lens-stack": `# Lens: stack

Ask: does this use the project's existing mechanisms?

Check: the framework's way to do it, existing helpers, dependency direction.

Use this lens before adding a library, a pattern, or a parallel implementation.`
,
};

export const GUIDE_TOPICS = Object.keys(GUIDES);

export function getGuide(topic: string): { topic: string; guide: string } {
  const text = GUIDES[topic];
  if (!text) {
    throw new Error(`unknown topic: ${topic}. available: ${GUIDE_TOPICS.join(", ")}`);
  }
  return { topic, guide: text };
}
