// api/main.ts — REST API NestJS trên cùng core với MCP và CLI.
// Chạy: npx tsx src/api/main.ts (hoặc npm run api). Port: MF_PORT hoặc 8787.
import "reflect-metadata";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { Module } from "@nestjs/common";
import type { ArgumentsHost, ExceptionFilter } from "@nestjs/common";
import { Catch, HttpException } from "@nestjs/common";
// hình dạng tối thiểu của express Response mà filter cần — tránh phụ thuộc @types/express
interface HttpResponse {
  status(code: number): { json(body: unknown): void };
}
import { CoreModule } from "../core/core.module.ts";
import { ApiController } from "./api.controller.ts";
import { AuthController } from "./auth.controller.ts";
import { AuthGuard } from "./auth.guard.ts";

// web/src/lib/api.ts đọc body.error — mọi lỗi đều trả về { error }
@Catch()
class ErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<HttpResponse>();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const message =
        typeof body === "string"
          ? body
          : body && typeof body === "object" && "message" in body
            ? Array.isArray((body as { message: unknown }).message)
              ? ((body as { message: string[] }).message).join("; ")
              : String((body as { message: unknown }).message)
            : exception.message;
      res.status(exception.getStatus()).json({ error: message });
      return;
    }
    const message = exception instanceof Error ? exception.message : String(exception);
    let status = 400;
    if (/not found/i.test(message)) status = 404;
    else if (/already exists/i.test(message)) status = 409;
    else if (/forbidden|insufficient permissions/i.test(message)) status = 403;
    else if (/invalid email or password|deactivated|unauthorized/i.test(message)) status = 401;
    res.status(status).json({ error: message });
  }
}

@Module({
  imports: [CoreModule],
  controllers: [ApiController, AuthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
class ApiModule {}

async function main(): Promise<void> {
  const port = Number(process.env.MF_PORT ?? 8787);
  const app = await NestFactory.create(ApiModule, { logger: false });
  app.useGlobalFilters(new ErrorFilter());
  await app.listen(port);
  console.log(`mindforge-personal api listening on http://localhost:${port}/api`);
}

if (typeof process.argv[1] === "string" && /(?:^|[\\/])main\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
