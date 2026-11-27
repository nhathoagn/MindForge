// actions.ts — server actions cho mọi mutation: nút bấm trên UI gọi thẳng,
// forward sang REST API của server rồi revalidate trang liên quan.
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api } from "./api";

export async function releaseDocumentAction(code: string): Promise<void> {
  await api.releaseDocument(code);
  revalidatePath("/documents");
  revalidatePath(`/documents/${code}`);
}

export async function approvePlanAction(taskCode: string, planId: number, formData: FormData): Promise<void> {
  const note = formData.get("note");
  await api.approvePlan(taskCode, planId, typeof note === "string" && note ? note : undefined);
  revalidatePath(`/tasks/${taskCode}`);
  revalidatePath("/tasks");
}

export async function rejectPlanAction(taskCode: string, planId: number, formData: FormData): Promise<void> {
  const note = formData.get("note");
  await api.rejectPlan(taskCode, planId, typeof note === "string" && note ? note : undefined);
  revalidatePath(`/tasks/${taskCode}`);
  revalidatePath("/tasks");
}

export async function rebaseTaskAction(code: string): Promise<void> {
  await api.rebaseTask(code);
  revalidatePath(`/tasks/${code}`);
  revalidatePath("/tasks");
}

export async function doneTaskAction(code: string): Promise<void> {
  await api.doneTask(code);
  revalidatePath(`/tasks/${code}`);
  revalidatePath("/tasks");
}

export async function reopenTaskAction(code: string): Promise<void> {
  await api.reopenTask(code);
  revalidatePath(`/tasks/${code}`);
  revalidatePath("/tasks");
}

export async function createTaskAction(formData: FormData): Promise<void> {
  const intent = formData.get("intent");
  if (typeof intent !== "string" || !intent.trim()) throw new Error("intent is required");
  const scopeDocuments = formData
    .getAll("doc")
    .filter((v): v is string => typeof v === "string" && v.length > 0);
  const gatePolicy = formData.get("gate");
  await api.createTask({
    intent: intent.trim(),
    scopeDocuments,
    gatePolicy: typeof gatePolicy === "string" && gatePolicy ? gatePolicy : undefined,
  });
  revalidatePath("/tasks");
  redirect("/tasks");
}

export async function answerFindingAction(id: number, formData: FormData): Promise<void> {
  const answer = formData.get("answer");
  if (typeof answer !== "string" || !answer.trim()) throw new Error("answer is required");
  await api.answerFinding(id, answer.trim());
  revalidatePath("/findings");
}

export async function rejectFindingAction(id: number): Promise<void> {
  await api.rejectFinding(id);
  revalidatePath("/findings");
}
