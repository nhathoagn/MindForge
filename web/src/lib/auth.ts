// auth.ts — quản lý cookie session và lấy thông tin user hiện tại trong Server Components/Actions.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError, api, type Permission, type UserView } from "./api";

export const SESSION_COOKIE = "mf_session";

export function hasPermission(user: UserView, perm: Permission): boolean {
  return user.permissions.includes(perm);
}

export async function setSessionCookie(token: string, expiresAt: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    expires: new Date(expiresAt),
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function getAuthState(): Promise<{ user: UserView | null; apiError: string | null }> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) {
    return { user: null, apiError: null };
  }
  try {
    const res = await api.me();
    return { user: res.user, apiError: null };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return { user: null, apiError: null };
    }
    return {
      user: null,
      apiError: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getCurrentUser(): Promise<UserView | null> {
  return (await getAuthState()).user;
}

export async function requireUser(): Promise<UserView> {
  const { user, apiError } = await getAuthState();
  if (apiError) {
    throw new Error(`Không kết nối được REST API: ${apiError}`);
  }
  if (!user) {
    redirect("/login");
  }
  return user;
}
