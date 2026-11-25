// Registration seam + composition root. The ONLY module besides src/main.ts that imports the
// MCP SDK: it wires adapters into ToolDeps and bridges SDK-free ToolDescriptors to McpServer.
import { McpServer } from "@modelcontextprotocol/server";
import type { CallToolResult, McpServerFactory } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createNodeRuntime } from "./adapters/node-runtime.js";
import type { Logger } from "./logging.js";
import { allTools } from "./tools/registry.js";
import { toolError } from "./tools/result.js";
import type { ToolContext, ToolDeps, ToolDescriptor } from "./tools/types.js";

export interface ServerFactoryOptions {
  log: Logger;
  /** Override the wired adapters (tests). */
  deps?: ToolDeps;
  /** Override the tool list (tests). Defaults to the registry. */
  tools?: readonly ToolDescriptor[];
}

/** What every handler of one server instance shares. */
interface Wiring {
  deps: ToolDeps;
  ctx: ToolContext;
  log: Logger;
}

function register(server: McpServer, tool: ToolDescriptor, { deps, ctx, log }: Wiring): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: z.object(tool.inputSchema),
      ...(tool.outputSchema && { outputSchema: z.object(tool.outputSchema) }),
      annotations: tool.annotations,
    },
    async (args: unknown): Promise<CallToolResult> => {
      try {
        // Spread: ToolResult is an interface (no index signature); the copy is a plain object type.
        return { ...(await tool.handler(args, deps, ctx)) };
      } catch (error) {
        // Safety net only: handlers return errors as results. A throw here is a bug.
        log.error("tool threw", {
          tool: tool.name,
          err: error instanceof Error ? (error.stack ?? null) : String(error),
        });
        return { ...toolError("internal", `${tool.name} failed unexpectedly; retry once, then report the bug.`) };
      }
    },
  );
}

/**
 * The factory serveStdio calls once per connection (and once for a discarded
 * `server/discover` probe). The same factory serves both protocol eras.
 */
export function createServerFactory(options: ServerFactoryOptions): McpServerFactory {
  const deps = options.deps ?? { runtime: createNodeRuntime() };
  const tools = options.tools ?? allTools;
  return ({ era }) => {
    const server = new McpServer(
      { name: deps.runtime.serverName(), version: deps.runtime.serverVersion() },
      { capabilities: { tools: {} } },
    );
    for (const tool of tools) register(server, tool, { deps, ctx: { protocolEra: era }, log: options.log });
    return server;
  };
}
