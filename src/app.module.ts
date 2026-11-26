// Composition root: imports the Slice modules, registers the tool safety net and configures the
// MCP server. Slice modules bind adapters to the ports' DI tokens (ADR-0019); the Write module
// joins here only when writes are enabled.
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { ReadModule } from "./read.module.js";
import { InternalErrorFilter } from "./tools/internal-error.filter.js";

const runtime = createNodeRuntime();

@Module({
  imports: [
    McpModule.forRoot({
      name: runtime.serverName(),
      version: runtime.serverVersion(),
      // stdio only: no Streamable HTTP endpoint.
      path: false,
      // Answer 2025 `initialize` clients too, until Claude Desktop, Claude Code and Cowork are
      // confirmed to open 2026-07-28 connections.
      stdio: { legacy: "serve" },
    }),
    CalibreCoreModule,
    ReadModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: InternalErrorFilter }],
})
export class AppModule {}
