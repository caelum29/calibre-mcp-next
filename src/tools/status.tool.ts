// calibre_status: is the Content Server reachable, which Libraries it serves, and how this server
// is set up. Never an error result for an unreachable Calibre: that is the answer, not a failure.
// Always loaded (ADR-0008).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { GET_STATUS, type GetStatus } from "../app/status.js";
import { formatStatus } from "../domain/diagnosis/status.js";
import { toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const fullTextSearch = z.enum(["enabled", "disabled", "unknown"]);

const statusOutput = z.object({
  server: z.object({ name: z.string(), version: z.string() }),
  protocolEra: z.enum(["modern", "legacy"]),
  contentServer: z.object({
    url: z.string(),
    reachable: z.boolean(),
    problem: z.object({ code: z.string(), retryable: z.boolean(), message: z.string() }).nullable(),
  }),
  calibreVersion: z.string(),
  libraries: z.union([
    z.array(z.object({ id: z.string(), name: z.string(), isDefault: z.boolean(), fullTextSearch })),
    z.literal("unknown"),
  ]),
  login: z.enum(["none", "digest", "basic", "unknown"]),
  writeGate: z.enum(["on", "off"]),
  warnings: z.array(z.string()),
  // Its shape is ServerSnapshot (src/domain/diagnosis/recent-errors.ts); declared open to stay inside the ADR-0010
  // schema budget. The text carries every fact of it, as of the rest of the report.
  serverLog: z.looseObject({}),
});

/** `calibre_status`: Content Server reachability, its Libraries and this server's setup. */
@Injectable()
export class StatusTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(GET_STATUS) private readonly run: GetStatus) {}

  @Tool({
    name: "calibre_status",
    title: "Calibre status",
    description:
      "Check the connection to Calibre. Reports whether the Content Server is reachable, the Calibre " +
      "version, each Library with its Library ID and whether full-text search is enabled, the login " +
      "in use, whether write tools are enabled, the MCP protocol era of this connection, and this " +
      "server's Recent errors: the Server faults it has seen since it started, grouped by tool, error " +
      "code and Library with a count and first and last time, plus its Content Server retries and " +
      "today's log file for a human to open. When " +
      "Calibre cannot be reached the result says why and what to do; it is not an error. Use it when " +
      "a Calibre tool fails or before the first call of a session. Not for choosing a Library or seeing " +
      "how many Books it holds: use calibre_list_libraries instead. Takes no arguments.",
    outputSchema: statusOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { "anthropic/alwaysLoad": true },
  })
  async status(_input: unknown, ctx: McpContext): Promise<ToolResult> {
    const report = await this.run({ era: ctx.era });
    return toolOk(formatStatus(report), report);
  }
}
