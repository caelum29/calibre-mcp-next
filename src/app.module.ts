// Composition root: imports the Slice modules, registers the tool safety net and the tool call line,
// and configures the MCP server. Slice modules bind adapters to the ports' DI tokens (ADR-0019); the
// Write module joins here only when writes are enabled.
import { Module, type INestApplicationContext } from "@nestjs/common";
import type { StdioStreams } from "./adapters/wire-tap.js";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { McpModule } from "@nestjs/mcp";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { ReadModule } from "./read.module.js";
import { InternalErrorFilter } from "./tools/internal-error.filter.js";
import { ToolCallInterceptor } from "./tools/tool-call.interceptor.js";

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
  providers: [
    { provide: APP_FILTER, useClass: InternalErrorFilter },
    // Inside the filter: it logs a throw with its duration and rethrows for the filter to answer.
    { provide: APP_INTERCEPTOR, useClass: ToolCallInterceptor },
  ],
})
export class AppModule {}

/**
 * Wrap the stdio streams in the wire tap (#72), as main.ts serves them and connectStdio({ tap }) tests
 * them: the SDK's own rejections reach the Server log.
 */
export function tappedStdio(_app: INestApplicationContext, streams: StdioStreams): StdioStreams {
  return streams;
}
