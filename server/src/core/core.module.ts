// core.module.ts — NestJS module gom toàn bộ domain logic.
// Ba entry point (REST api, MCP stdio, CLI) cùng resolve service từ module này.
import { Module } from "@nestjs/common";
import { DbService } from "./db.ts";
import { DocumentsService } from "./documents.service.ts";
import { DocSearchService } from "./docsearch.service.ts";
import { FindingsService } from "./findings.service.ts";
import { TasksService } from "./tasks.service.ts";
import { ScreensService } from "./screens.service.ts";

@Module({
  providers: [DbService, DocumentsService, DocSearchService, FindingsService, TasksService, ScreensService],
  exports: [DbService, DocumentsService, DocSearchService, FindingsService, TasksService, ScreensService],
})
export class CoreModule {}
