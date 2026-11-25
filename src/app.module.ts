// Composition root: binds adapters to the ports' DI tokens, registers the tool providers and the
// tool safety net, and configures the MCP server. The only module that knows every layer.
import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { RUNTIME_INFO } from "./app/ports.js";
import { InternalErrorFilter } from "./tools/internal-error.filter.js";
import { toolProviders } from "./tools/registry.js";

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
  ],
  providers: [
    { provide: RUNTIME_INFO, useValue: runtime },
    { provide: APP_FILTER, useClass: InternalErrorFilter },
    ...toolProviders,
  ],
})
export class AppModule {}
