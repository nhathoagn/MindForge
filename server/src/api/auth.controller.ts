// auth.controller.ts — REST endpoint đăng ký, đăng nhập, quản lý token cá nhân và phân quyền user.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { z } from "zod";
import { AuthService, type AuthUser } from "../core/auth.service.ts";
import { ROLES } from "../core/rbac.ts";
import { CurrentToken, CurrentUser, Public, RequirePermissions } from "./auth.guard.ts";
import { parseOr400 } from "./validate.ts";

@Controller()
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Public()
  @Post("api/auth/register")
  async register(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        email: z.string().email(),
        name: z.string().min(1).max(100),
        password: z.string().min(8).max(200),
      }),
      body,
    );
    return this.auth.register(input);
  }

  @Public()
  @Post("api/auth/login")
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        email: z.string().email(),
        password: z.string().min(1),
      }),
      body,
    );
    try {
      return await this.auth.login(input);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new UnauthorizedException(msg);
    }
  }

  @Post("api/auth/logout")
  @HttpCode(HttpStatus.OK)
  async logout(@CurrentToken() token: string | undefined) {
    if (token) await this.auth.logout(token);
    return { ok: true };
  }

  @Get("api/auth/me")
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Get("api/auth/tokens")
  async listTokens(@CurrentUser() user: AuthUser) {
    return this.auth.listApiTokens(user.id);
  }

  @Post("api/auth/tokens")
  async createToken(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parseOr400(
      z.object({ name: z.string().min(1).max(100) }),
      body,
    );
    return this.auth.createApiToken(user.id, input.name);
  }

  @Post("api/auth/tokens/:id/revoke")
  @HttpCode(HttpStatus.OK)
  async revokeToken(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.auth.revokeApiToken(user.id, id, user.role === "admin");
  }

  @RequirePermissions("user:manage")
  @Get("api/users")
  async listUsers() {
    return this.auth.listUsers();
  }

  @RequirePermissions("user:manage")
  @Post("api/users")
  async createUser(@Body() body: unknown) {
    const input = parseOr400(
      z.object({
        email: z.string().email(),
        name: z.string().min(1).max(100),
        password: z.string().min(8).max(200),
        role: z.enum(ROLES),
      }),
      body,
    );
    return this.auth.createUser(input);
  }

  @RequirePermissions("user:manage")
  @Post("api/users/:id/role")
  @HttpCode(HttpStatus.OK)
  async updateUserRole(@Param("id") id: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ role: z.enum(ROLES) }), body);
    return this.auth.updateUserRole(id, input.role);
  }

  @RequirePermissions("user:manage")
  @Post("api/users/:id/status")
  @HttpCode(HttpStatus.OK)
  async updateUserStatus(@Param("id") id: string, @Body() body: unknown) {
    const input = parseOr400(z.object({ isActive: z.boolean() }), body);
    return this.auth.updateUserStatus(id, input.isActive);
  }
}
