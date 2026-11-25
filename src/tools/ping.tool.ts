// ping: liveness check. Reports server version, the negotiated protocol era and uptime.
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { ping } from "../app/ping.js";
import { RUNTIME_INFO, type RuntimeInfo } from "../app/ports.js";
import { formatPing } from "../domain/ping.js";
import { toolOk } from "./result.js";
import type { ToolResult } from "./types.js";

const pingOutput = z.object({
  ok: z.literal(true),
  server: z.string(),
  version: z.string(),
  protocolEra: z.enum(["modern", "legacy"]),
  node: z.string(),
  uptimeMs: z.number(),
});

@Injectable()
export class PingTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(RUNTIME_INFO) private readonly runtime: RuntimeInfo) {}

  @Tool({
    name: "ping",
    title: "Ping",
    description:
      "Check that the Calibre MCP server is running. Returns the server version, the MCP protocol era " +
      "of this connection (modern = 2026-07-28, legacy = 2025 handshake) and process uptime. Takes no arguments.",
    outputSchema: pingOutput,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  })
  ping(_input: unknown, ctx: McpContext): ToolResult {
    const report = ping(this.runtime, ctx.era);
    return toolOk(formatPing(report), { ...report });
  }
}
