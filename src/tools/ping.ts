// ping: liveness check. Reports server version, the negotiated protocol era and uptime.
import { z } from "zod";
import { ping } from "../app/ping.js";
import { formatPing } from "../domain/ping.js";
import { toolOk } from "./result.js";
import type { ToolDescriptor } from "./types.js";

export const pingTool: ToolDescriptor = {
  name: "ping",
  title: "Ping",
  description:
    "Check that the Calibre MCP server is running. Returns the server version, the MCP protocol era " +
    "of this connection (modern = 2026-07-28, legacy = 2025 handshake) and process uptime. Takes no arguments.",
  inputSchema: {},
  outputSchema: {
    ok: z.literal(true),
    server: z.string(),
    version: z.string(),
    protocolEra: z.enum(["modern", "legacy"]),
    node: z.string(),
    uptimeMs: z.number(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_args, deps, ctx) => {
    const report = ping(deps.runtime, ctx.protocolEra);
    return toolOk(formatPing(report), { ...report });
  },
};
