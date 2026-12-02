// actions.ts — server actions cho mọi mutation: nút bấm trên UI gọi thẳng,
// forward sang REST API của server rồi revalidate trang liên quan.
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { api, type Role } from "./api";
import { clearSessionCookie, setSessionCookie } from "./auth";

export interface ActionState {
  error?: string;
  ok?: string;
}

export interface TokenActionState {
  error?: string;
  token?: string;
  name?: string;
}

export async function loginAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  if (!email || !password) {
    return { error: "Vui lòng nhập email và mật khẩu" };
  }
  try {
    const res = await api.login({ email, password });
    await setSessionCookie(res.token, res.expiresAt);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  redirect("/");
}

export async function registerAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirmPassword") ?? "");
  if (!email || !name || !password) {
    return { error: "Vui lòng điền đầy đủ thông tin" };
  }
  if (password.length < 8) {
    return { error: "Mật khẩu phải có ít nhất 8 ký tự" };
  }
  if (password !== confirm) {
    return { error: "Mật khẩu xác nhận không khớp" };
  }
  try {
    const res = await api.register({ email, name, password });
    await setSessionCookie(res.token, res.expiresAt);
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  try {
    await api.logout();
  } catch {
    // ignore logout API failure when clearing cookie
  }
  await clearSessionCookie();
  redirect("/login");
}

export async function createTokenAction(
  _prev: TokenActionState,
  formData: FormData,
): Promise<TokenActionState> {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Vui lòng nhập tên token" };
  try {
    const created = await api.createToken(name);
    revalidatePath("/account");
    return { token: created.token, name: created.name };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function revokeTokenAction(id: string): Promise<void> {
  await api.revokeToken(id);
  revalidatePath("/account");
}

export async function createUserAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const role = String(formData.get("role") ?? "viewer") as Role;
  if (!email || !name || !password) {
    return { error: "Vui lòng điền đầy đủ thông tin" };
  }
  if (password.length < 8) {
    return { error: "Mật khẩu phải có ít nhất 8 ký tự" };
  }
  try {
    await api.createUser({ email, name, password, role });
    revalidatePath("/users");
    return { ok: `Đã tạo tài khoản ${email} (${role})` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function updateUserRoleAction(userId: string, formData: FormData): Promise<void> {
  const role = String(formData.get("role") ?? "") as Role;
  if (!role) return;
  await api.updateUserRole(userId, role);
  revalidatePath("/users");
}

export async function toggleUserStatusAction(userId: string, isActive: boolean): Promise<void> {
  await api.updateUserStatus(userId, isActive);
  revalidatePath("/users");
}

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

export async function upsertScreenAction(formData: FormData): Promise<void> {
  const code = formData.get("code");
  const name = formData.get("name");
  if (typeof code !== "string" || !code.trim()) throw new Error("code is required");
  if (typeof name !== "string" || !name.trim()) throw new Error("name is required");
  const type = formData.get("type");
  const module = formData.get("module");
  const description = formData.get("description");
  const uiLink = formData.get("uiLink");
  await api.upsertScreen({
    code: code.trim(),
    name: name.trim(),
    type: typeof type === "string" && type ? type : undefined,
    module: typeof module === "string" && module ? module : undefined,
    description: typeof description === "string" && description ? description : undefined,
    uiLink: typeof uiLink === "string" && uiLink ? uiLink : undefined,
    isEntry: formData.get("isEntry") === "on",
  });
  revalidatePath("/screens");
  revalidatePath("/map");
}

export async function deprecateScreenAction(code: string): Promise<void> {
  await api.deprecateScreen(code);
  revalidatePath("/screens");
  revalidatePath(`/screens/${code}`);
  revalidatePath("/map");
}

export async function linkDocumentAction(code: string, formData: FormData): Promise<void> {
  const documentCode = formData.get("documentCode");
  if (typeof documentCode !== "string" || !documentCode.trim()) throw new Error("document code is required");
  await api.linkScreenDocument(code, documentCode.trim());
  revalidatePath(`/screens/${code}`);
}

export async function unlinkDocumentAction(code: string, documentCode: string): Promise<void> {
  await api.unlinkScreenDocument(code, documentCode);
  revalidatePath(`/screens/${code}`);
}

export async function addTransitionAction(formData: FormData): Promise<void> {
  const fromScreen = formData.get("fromScreen");
  const toScreen = formData.get("toScreen");
  if (typeof fromScreen !== "string" || !fromScreen.trim()) throw new Error("from screen is required");
  if (typeof toScreen !== "string" || !toScreen.trim()) throw new Error("to screen is required");
  const trigger = formData.get("trigger");
  const role = formData.get("role");
  await api.addTransition({
    fromScreen: fromScreen.trim(),
    toScreen: toScreen.trim(),
    trigger: typeof trigger === "string" && trigger ? trigger : undefined,
    role: role === "side" ? "side" : "main",
  });
  revalidatePath("/map");
  revalidatePath(`/screens/${fromScreen.trim()}`);
  revalidatePath(`/screens/${toScreen.trim()}`);
}
