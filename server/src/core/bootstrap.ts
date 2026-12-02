// bootstrap.ts — tạo Nest application context một lần cho entry point không phải HTTP
// (MCP stdio, CLI, test). REST API dùng NestFactory.create nên không qua đây.
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { INestApplicationContext } from "@nestjs/common";
import { CoreModule } from "./core.module.ts";
import { AuthService } from "./auth.service.ts";
import { DocumentsService } from "./documents.service.ts";
import { DocSearchService } from "./docsearch.service.ts";
import { FindingsService } from "./findings.service.ts";
import { TasksService } from "./tasks.service.ts";
import { ScreensService } from "./screens.service.ts";

export interface Core {
  auth: AuthService;
  documents: DocumentsService;
  docsearch: DocSearchService;
  findings: FindingsService;
  tasks: TasksService;
  screens: ScreensService;
}

export async function createCore(): Promise<{ app: INestApplicationContext; core: Core }> {
  const app = await NestFactory.createApplicationContext(CoreModule, { logger: false });
  return {
    app,
    core: {
      auth: app.get(AuthService),
      documents: app.get(DocumentsService),
      docsearch: app.get(DocSearchService),
      findings: app.get(FindingsService),
      tasks: app.get(TasksService),
      screens: app.get(ScreensService),
    },
  };
}
