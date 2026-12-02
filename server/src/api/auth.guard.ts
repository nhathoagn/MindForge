// auth.guard.ts — global NestJS guard cho xác thực token và kiểm tra RBAC theo route metadata.
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  createParamDecorator,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthService, type AuthUser } from "../core/auth.service.ts";
import { hasAllPermissions, type Permission } from "../core/rbac.ts";

export const IS_PUBLIC_KEY = "mf:public";
export const PERMISSIONS_KEY = "mf:permissions";

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermissions = (...perms: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, perms);

interface AuthRequest {
  headers: Record<string, string | string[] | undefined>;
  user?: AuthUser;
  authToken?: string;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    if (!req.user) throw new UnauthorizedException("Authentication required");
    return req.user;
  },
);

export const CurrentToken = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    return req.authToken;
  },
);

function headerString(val: string | string[] | undefined): string | undefined {
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k !== name) continue;
    const raw = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}

export function extractTokenFromHeaders(
  headers: Record<string, string | string[] | undefined>,
): string | undefined {
  const auth = headerString(headers["authorization"]);
  if (auth) {
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (m?.[1]) return m[1].trim();
  }
  const mcpToken = headerString(headers["x-mcp-token"]);
  if (mcpToken?.trim()) return mcpToken.trim();
  const cookieToken = readCookie(headerString(headers["cookie"]), "mf_session");
  if (cookieToken?.trim()) return cookieToken.trim();
  return undefined;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthRequest>();
    const rawToken = extractTokenFromHeaders(req.headers);
    if (!rawToken) {
      throw new UnauthorizedException("Authentication required");
    }

    const user = await this.auth.authenticateToken(rawToken);
    if (!user) {
      throw new UnauthorizedException("Invalid or expired token");
    }

    req.user = user;
    req.authToken = rawToken;

    const requiredPerms =
      this.reflector.getAllAndOverride<Permission[]>(PERMISSIONS_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (requiredPerms.length > 0 && !hasAllPermissions(user.role, requiredPerms)) {
      throw new ForbiddenException("Insufficient permissions");
    }
    return true;
  }
}
