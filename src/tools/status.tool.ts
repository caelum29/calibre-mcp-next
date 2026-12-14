// calibre_status: is the Content Server reachable, which Libraries it serves, and how this server
// is set up. Never an error result for an unreachable Calibre: that is the answer, not a failure.
// Always loaded (ADR-0008).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { GET_STATUS, type GetStatus } from "../app/status.js";
import type { WriteAccess } from "../domain/content-server/write-access.js";
import type { ConverterStatus } from "../domain/diagnosis/converters.js";
import type { ServerSnapshot } from "../domain/diagnosis/recent-errors.js";
import type { Toolset } from "../domain/kernel/toolset.js";
import { formatStatus, writesOffNoteOf, type StatusReport } from "../domain/diagnosis/status.js";
import { clientCapabilitiesOf } from "./kit/elicitation.js";
import { toolOk } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const fullTextSearch = z.enum(["enabled", "disabled", "unknown"]);

// Loose at the top: writes_off_note (string, or null with the Write gate on; #36),
// client_capabilities (string[] or "unknown"), confirmation_path ("elicitation" or
// "in_band", ADR-0003 point 4), toolsets and empty_toolsets (the Toolsets that are on, and those of
// them with no tools yet, #178) ride undeclared to stay inside the ADR-0010 schema budget; StatusWire
// types them, and the text carries them all.
const declaredStatus = z.object({
  server: z.object({ name: z.string(), version: z.string() }),
  protocol_era: z.enum(["modern", "legacy"]),
  content_server: z.object({
    url: z.string(),
    reachable: z.boolean(),
    problem: z.object({ code: z.string(), retryable: z.boolean(), message: z.string() }).nullable(),
  }),
  calibre_version: z.string(),
  libraries: z.union([
    z.array(
      z.object({ library_id: z.string(), name: z.string(), is_default: z.boolean(), full_text_search: fullTextSearch }),
    ),
    z.literal("unknown"),
  ]),
  // none, digest, basic or unknown; a plain string keeps the snake_case schema inside the ADR-0010 budget
  login: z.string(),
  write_gate: z.enum(["on", "off"]),
  // Declared in full: it puts the schema past the ADR-0010 budget, through the catalog lint's exception
  // table (decided with Artem on 2026-12-01, #223). `reason` is absent only for `allowed`.
  write_access: z.object({ access: z.enum(["allowed", "refused", "unknown"]), reason: z.string().optional() }),
  // `path` is absent for a missing converter (#111)
  converters: z.array(z.object({ name: z.string(), found: z.boolean(), path: z.string().optional() })),
  warnings: z.array(z.string()),
  // Its shape is ServerLogWire below; declared open to stay inside the ADR-0010 schema budget. The text
  // carries every fact of it, as of the rest of the report.
  server_log: z.looseObject({}),
});

const statusOutput = declaredStatus.loose();

/** The Server log's snapshot under its wire names: lint cannot see inside the open server_log. */
type ServerLogWire = {
  pid: number;
  uptime_ms: number;
  log_file: string | null;
  content_server_retries: { retries: number; gave_ups: number; last_at?: string };
  recent_errors: {
    tool: string;
    error_code: string;
    library_id: string | null;
    count: number;
    first_at: string;
    last_at: string;
  }[];
};

/** One converter on the wire; `path` only when it was found (#111). */
type ConverterWire = { name: string; found: true; path: string } | { name: string; found: false };

type StatusWire = Omit<z.infer<typeof declaredStatus>, "server_log" | "write_access" | "converters"> & {
  converters: ConverterWire[];
  write_access: WriteAccess;
  server_log: ServerLogWire;
  writes_off_note: string | null;
  client_capabilities: string[] | "unknown";
  confirmation_path: "elicitation" | "in_band";
  toolsets: Toolset[];
  empty_toolsets: Toolset[];
};

function serverLogWire(log: ServerSnapshot): ServerLogWire {
  const { retries, gaveUps, lastAt } = log.contentServerRetries;
  return {
    pid: log.pid,
    uptime_ms: log.uptimeMs,
    log_file: log.logFile,
    // last_at stays absent before the first retry, as in the snapshot
    content_server_retries: { retries, gave_ups: gaveUps, ...(lastAt !== undefined && { last_at: lastAt }) },
    recent_errors: log.recentErrors.map((g) => ({
      tool: g.tool,
      error_code: g.errorCode,
      library_id: g.libraryId,
      count: g.count,
      first_at: g.firstAt,
      last_at: g.lastAt,
    })),
  };
}

const converterWire = (c: ConverterStatus): ConverterWire =>
  c.found ? { name: c.name, found: true, path: c.path } : { name: c.name, found: false };

/** The report under its wire names (ADR-0008, *Wire names*). */
function wireOf(report: StatusReport): StatusWire {
  const { libraries } = report;
  return {
    server: { name: report.server.name, version: report.server.version },
    protocol_era: report.protocolEra,
    content_server: {
      url: report.contentServer.url,
      reachable: report.contentServer.reachable,
      problem: report.contentServer.problem,
    },
    calibre_version: report.calibreVersion,
    libraries:
      libraries === "unknown"
        ? libraries
        : libraries.map((l) => ({
            library_id: l.id,
            name: l.name,
            is_default: l.isDefault,
            full_text_search: l.fullTextSearch,
          })),
    login: report.login,
    write_gate: report.writeGate,
    writes_off_note: writesOffNoteOf(report),
    toolsets: [...report.toolsets],
    empty_toolsets: [...report.emptyToolsets],
    write_access: report.writeAccess,
    client_capabilities: report.clientCapabilities,
    confirmation_path: report.confirmationPath,
    converters: report.converters.map(converterWire),
    warnings: report.warnings,
    server_log: serverLogWire(report.serverLog),
  };
}

/** `calibre_status`: Content Server reachability, its Libraries and this server's setup. */
@Injectable()
export class StatusTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "core";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(GET_STATUS) private readonly run: GetStatus) {}

  @Tool({
    name: "calibre_status",
    title: "Calibre status",
    description:
      "Check the connection to Calibre. Reports whether the Content Server is reachable, the Calibre " +
      "version, each Library with its Library ID and whether full-text search is enabled, the login " +
      "in use, the local text converters, which Toolsets are on, whether write tools are enabled and whether Calibre accepts " +
      "writes from this login, the MCP protocol era of this connection, the capabilities " +
      "its client declared and so whether destructive writes ask the user through elicitation, and this " +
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
    const report = await this.run({ era: ctx.era, clientCapabilities: clientCapabilitiesOf(ctx) });
    return toolOk(formatStatus(report), wireOf(report));
  }
}
