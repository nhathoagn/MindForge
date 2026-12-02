// rbac.ts — định nghĩa 5 vai trò domain MindForge và ma trận phân quyền.
export const ROLES = ["admin", "ba", "reviewer", "dev", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  "read",
  "doc:write",
  "screen:write",
  "task:create",
  "task:work",
  "task:review",
  "task:rebase",
  "finding:propose",
  "finding:decide",
  "user:manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  ba: ["read", "doc:write", "screen:write", "task:create", "task:rebase", "finding:decide"],
  reviewer: ["read", "task:review", "task:rebase"],
  dev: ["read", "task:work", "finding:propose"],
  viewer: ["read"],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function permissionsForRole(role: Role): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

export function hasPermission(role: Role, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(perm);
}

export function hasAllPermissions(role: Role, perms: readonly Permission[]): boolean {
  return perms.every((p) => hasPermission(role, p));
}

export function assertPermission(
  actor: { role: Role; email?: string },
  perm: Permission,
  actionLabel?: string,
): void {
  if (!hasPermission(actor.role, perm)) {
    const action = actionLabel ? ` for ${actionLabel}` : "";
    const who = actor.email ? ` (${actor.email})` : "";
    throw new Error(
      `forbidden: role '${actor.role}'${who} lacks '${perm}' permission${action}`,
    );
  }
}
