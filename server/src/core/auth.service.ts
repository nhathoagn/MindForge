// auth.service.ts — xác thực người dùng (scrypt + opaque token SHA-256) và quản lý vai trò/token.
// Không phụ thuộc thư viện auth ngoài; chỉ dùng node:crypto.
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { PoolClient } from "pg";
import { DbService, nowIso } from "./db.ts";
import { isRole, permissionsForRole, type Permission, type Role } from "./rbac.ts";

const USER_LOCK_ID = 74192831;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 8;

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: Role;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
}

interface ApiTokenRow {
  id: string;
  user_id: string;
  name: string;
  token_prefix: string;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  permissions: Permission[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionResult {
  token: string;
  expiresAt: string;
  user: AuthUser;
}

export interface ApiTokenView {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedApiToken extends ApiTokenView {
  token: string;
}

function normalizeEmail(email: string): string {
  const norm = email.trim().toLowerCase();
  if (!norm || !norm.includes("@")) {
    throw new Error("invalid email address");
  }
  return norm;
}

function validatePassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

export function hashPassword(password: string): string {
  validatePassword(password);
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function rowToAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    isActive: row.is_active,
    permissions: permissionsForRole(row.role),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function rowToTokenView(row: ApiTokenRow): ApiTokenView {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    revokedAt: row.revoked_at ? new Date(row.revoked_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

@Injectable()
export class AuthService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  private async issueSession(
    client: Pick<PoolClient, "query">,
    userId: string,
  ): Promise<{ token: string; expiresAt: string }> {
    const token = `mfs_${randomBytes(32).toString("base64url")}`;
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await client.query(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), userId, hashToken(token), expiresAt, nowIso()],
    );
    return { token, expiresAt };
  }

  async register(input: {
    email: string;
    name: string;
    password: string;
  }): Promise<AuthSessionResult> {
    const email = normalizeEmail(input.email);
    const name = input.name.trim();
    if (!name) throw new Error("name is required");
    const passwordHash = hashPassword(input.password);

    return this.db.withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [USER_LOCK_ID]);
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1`,
        [email],
      );
      if (existing.rows.length > 0) {
        throw new Error(`email already exists: ${email}`);
      }
      const countRes = await client.query<{ n: string }>(`SELECT COUNT(*) AS n FROM users`);
      const isFirst = Number(countRes.rows[0]?.n ?? 0) === 0;
      const role: Role = isFirst ? "admin" : "viewer";
      const now = nowIso();
      const id = randomUUID();
      const inserted = await client.query<UserRow>(
        `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, $6, $6)
         RETURNING *`,
        [id, email, name, passwordHash, role, now],
      );
      const session = await this.issueSession(client, id);
      return {
        token: session.token,
        expiresAt: session.expiresAt,
        user: rowToAuthUser(inserted.rows[0]),
      };
    });
  }

  async createUser(input: {
    email: string;
    name: string;
    password: string;
    role: Role;
  }): Promise<AuthUser> {
    if (!isRole(input.role)) throw new Error(`invalid role: ${input.role}`);
    const email = normalizeEmail(input.email);
    const name = input.name.trim();
    if (!name) throw new Error("name is required");
    const passwordHash = hashPassword(input.password);

    return this.db.withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [USER_LOCK_ID]);
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1`,
        [email],
      );
      if (existing.rows.length > 0) {
        throw new Error(`email already exists: ${email}`);
      }
      const now = nowIso();
      const inserted = await client.query<UserRow>(
        `INSERT INTO users (id, email, name, password_hash, role, is_active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, $6, $6)
         RETURNING *`,
        [randomUUID(), email, name, passwordHash, input.role, now],
      );
      return rowToAuthUser(inserted.rows[0]);
    });
  }

  async login(input: { email: string; password: string }): Promise<AuthSessionResult> {
    const email = input.email.trim().toLowerCase();
    const row = await this.db.one<UserRow>(`SELECT * FROM users WHERE email = $1`, [email]);
    if (!row || !verifyPassword(input.password, row.password_hash)) {
      throw new Error("Invalid email or password");
    }
    if (!row.is_active) {
      throw new Error("Account is deactivated");
    }
    const session = await this.db.withTransaction((client) => this.issueSession(client, row.id));
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: rowToAuthUser(row),
    };
  }

  async logout(rawToken: string): Promise<void> {
    if (!rawToken) return;
    await this.db.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashToken(rawToken)]);
  }

  async authenticateToken(rawToken: string): Promise<AuthUser | null> {
    const token = rawToken.trim();
    if (!token) return null;
    const tokenHash = hashToken(token);

    if (token.startsWith("mfs_")) {
      const row = await this.db.one<UserRow>(
        `SELECT u.*
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [tokenHash],
      );
      if (!row || !row.is_active) return null;
      return rowToAuthUser(row);
    }

    if (token.startsWith("mfp_")) {
      const row = await this.db.one<UserRow & { api_token_id: string }>(
        `SELECT u.*, t.id AS api_token_id
         FROM api_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = $1 AND t.revoked_at IS NULL`,
        [tokenHash],
      );
      if (!row || !row.is_active) return null;
      await this.db.query(`UPDATE api_tokens SET last_used_at = $1 WHERE id = $2`, [
        nowIso(),
        row.api_token_id,
      ]);
      return rowToAuthUser(row);
    }

    return null;
  }

  async byId(id: string): Promise<AuthUser | null> {
    const row = await this.db.one<UserRow>(`SELECT * FROM users WHERE id = $1`, [id]);
    return row ? rowToAuthUser(row) : null;
  }

  async byEmail(email: string): Promise<AuthUser | null> {
    const row = await this.db.one<UserRow>(`SELECT * FROM users WHERE email = $1`, [
      email.trim().toLowerCase(),
    ]);
    return row ? rowToAuthUser(row) : null;
  }

  async listUsers(): Promise<AuthUser[]> {
    const rows = await this.db.all<UserRow>(`SELECT * FROM users ORDER BY created_at, email`);
    return rows.map(rowToAuthUser);
  }

  private async ensureAnotherActiveAdmin(client: PoolClient, targetUserId: string): Promise<void> {
    const res = await client.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND is_active = true AND id != $1`,
      [targetUserId],
    );
    if (Number(res.rows[0]?.n ?? 0) === 0) {
      throw new Error("cannot remove or deactivate the last active admin");
    }
  }

  async updateUserRole(id: string, role: Role): Promise<AuthUser> {
    if (!isRole(role)) throw new Error(`invalid role: ${role}`);
    return this.db.withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [USER_LOCK_ID]);
      const cur = await client.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [id]);
      const user = cur.rows[0];
      if (!user) throw new Error(`user not found: ${id}`);
      if (user.role === "admin" && user.is_active && role !== "admin") {
        await this.ensureAnotherActiveAdmin(client, id);
      }
      const updated = await client.query<UserRow>(
        `UPDATE users SET role = $1, updated_at = $2 WHERE id = $3 RETURNING *`,
        [role, nowIso(), id],
      );
      return rowToAuthUser(updated.rows[0]);
    });
  }

  async updateUserStatus(id: string, isActive: boolean): Promise<AuthUser> {
    return this.db.withTransaction(async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock($1)`, [USER_LOCK_ID]);
      const cur = await client.query<UserRow>(`SELECT * FROM users WHERE id = $1`, [id]);
      const user = cur.rows[0];
      if (!user) throw new Error(`user not found: ${id}`);
      if (user.role === "admin" && user.is_active && !isActive) {
        await this.ensureAnotherActiveAdmin(client, id);
      }
      const updated = await client.query<UserRow>(
        `UPDATE users SET is_active = $1, updated_at = $2 WHERE id = $3 RETURNING *`,
        [isActive, nowIso(), id],
      );
      if (!isActive) {
        await client.query(`DELETE FROM sessions WHERE user_id = $1`, [id]);
      }
      return rowToAuthUser(updated.rows[0]);
    });
  }

  async createApiToken(userId: string, name: string): Promise<CreatedApiToken> {
    const cleanName = name.trim();
    if (!cleanName) throw new Error("token name is required");
    const user = await this.byId(userId);
    if (!user) throw new Error(`user not found: ${userId}`);
    const rawToken = `mfp_${randomBytes(32).toString("base64url")}`;
    const tokenPrefix = rawToken.slice(0, 12);
    const row = await this.db.one<ApiTokenRow>(
      `INSERT INTO api_tokens (id, user_id, name, token_prefix, token_hash, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, user_id, name, token_prefix, last_used_at, revoked_at, created_at`,
      [randomUUID(), userId, cleanName, tokenPrefix, hashToken(rawToken), nowIso()],
    );
    return {
      ...rowToTokenView(row!),
      token: rawToken,
    };
  }

  async listApiTokens(userId: string): Promise<ApiTokenView[]> {
    const rows = await this.db.all<ApiTokenRow>(
      `SELECT id, user_id, name, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );
    return rows.map(rowToTokenView);
  }

  async revokeApiToken(userId: string, tokenId: string, isAdmin = false): Promise<ApiTokenView> {
    const existing = await this.db.one<ApiTokenRow>(
      `SELECT id, user_id, name, token_prefix, last_used_at, revoked_at, created_at
       FROM api_tokens WHERE id = $1`,
      [tokenId],
    );
    if (!existing) throw new Error(`token not found: ${tokenId}`);
    if (!isAdmin && existing.user_id !== userId) {
      throw new Error("forbidden: cannot revoke another user's token");
    }
    if (existing.revoked_at) return rowToTokenView(existing);
    const updated = await this.db.one<ApiTokenRow>(
      `UPDATE api_tokens SET revoked_at = $1 WHERE id = $2
       RETURNING id, user_id, name, token_prefix, last_used_at, revoked_at, created_at`,
      [nowIso(), tokenId],
    );
    return rowToTokenView(updated!);
  }
}
