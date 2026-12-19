// Composition root: imports the Slice modules, registers the tool safety net, the tool call line and
// the tool schemas, and configures the MCP server and its extensions (ADR-0038). Slice modules bind
// adapters to the ports' DI tokens (ADR-0019); the Write module joins only with writes on and the
// write Toolset listed (#178); the Curation module always.
import { Module, type DynamicModule, type Provider } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR, ModuleRef } from "@nestjs/core";
import { McpModule, type McpModuleOptions } from "@nestjs/mcp";
import { SERVER_LOG, TOOL_SCHEMAS, type ServerLog, type ToolSchemas } from "./app/ports/log.js";
import { serverInstructionsOf } from "./domain/diagnosis/status.js";
import { createNodeRuntime } from "./adapters/runtime/node-runtime.js";
import { CalibreCoreModule } from "./calibre-core.module.js";
import { CurationModule } from "./curation.module.js";
import type { LoadedRuntime } from "./load-runtime.js";
import { ReadModule } from "./read.module.js";
import { WriteModule } from "./write.module.js";
import { MCP_EXTENSIONS, mcpExtensions } from "./tools/extensions/registry.js";
import { InternalErrorFilter } from "./tools/pipeline/internal-error.filter.js";
import { RegistryToolSchemas } from "./tools/pipeline/registry-tool-schemas.js";
import { ToolCallInterceptor } from "./tools/pipeline/tool-call.interceptor.js";

const runtime = createNodeRuntime();

// A provider beside the options factory, so tests override the token like any port. What the extensions
// read is looked up per request: it belongs to other modules, and TOOL_SCHEMAS reads the registry of
// the McpModule that is being configured here.
const extensionsProvider: Provider = {
  provide: MCP_EXTENSIONS,
  inject: [ModuleRef],
  useFactory: (modules: ModuleRef) =>
    mcpExtensions({
      log: () => modules.get<ServerLog>(SERVER_LOG, { strict: false }),
      schemas: () => modules.get<ToolSchemas>(TOOL_SCHEMAS, { strict: false }),
    }),
};

/** Root module: the Slice modules, the tool safety net and call line, and the stdio MCP server config. */
@Module({})
export class AppModule {
  /**
   * The root module over the values main.ts loaded before the module graph is built: the Write
   * module joins only with the Write gate on, so with it off no write tool is listed (ADR-0009).
   */
  static forRoot(loaded: LoadedRuntime): DynamicModule {
    const { settings } = loaded;
    const instructions = serverInstructionsOf(settings.writeEnabled);
    return {
      module: AppModule,
      imports: [
        McpModule.forRootAsync({
          // stdio only: no Streamable HTTP endpoint.
          path: false,
          provideInjectionTokensFrom: [extensionsProvider],
          inject: [MCP_EXTENSIONS],
          useFactory: (extensions: NonNullable<McpModuleOptions["extensions"]>): McpModuleOptions => ({
            name: runtime.serverName(),
            version: runtime.serverVersion(),
            ...(instructions !== undefined && { instructions }),
            // Answer 2025 `initialize` clients too, until Claude Desktop, Claude Code and Cowork are
            // confirmed to open 2026-07-28 connections.
            stdio: { legacy: "serve" },
            // Set up on every server instance, before its tools are registered (ADR-0052).
            extensions,
          }),
        }),
        CalibreCoreModule.forRoot(loaded),
        ReadModule.forRoot(settings),
        // read-only proposals: registered whatever the Write gate says (ADR-0041)
        CurationModule.forRoot(settings),
        // write tools need the Write gate and the write Toolset both (#178)
        ...(settings.writeEnabled && settings.toolsets.includes("write") ? [WriteModule] : []),
      ],
      providers: [
        { provide: APP_FILTER, useClass: InternalErrorFilter },
        // Inside the filter: it logs a throw with its duration and rethrows for the filter to answer.
        { provide: APP_INTERCEPTOR, useClass: ToolCallInterceptor },
        // Next to McpModule, whose registry holds the tool schemas; the interceptor and the extensions read them.
        { provide: TOOL_SCHEMAS, useClass: RegistryToolSchemas },
      ],
    };
  }
}
