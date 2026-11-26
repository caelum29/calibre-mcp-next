// Closes every tool call with one `tool call` line in the Server log (ADR-0020), successful ones
// included: it opens the call's scope, times the handler and reads its result. A throw is logged
// here, once, and rethrown, so InternalErrorFilter (which wraps this chain) still answers `[internal]`.
import { Inject, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import { McpExecutionContext, McpRegistry, type McpContext, type McpContextType } from "@nestjs/mcp";
import { from, lastValueFrom, type Observable } from "rxjs";
import { z } from "zod";
import { SERVER_LOG, type ServerLog } from "../app/ports.js";
import { parseTraceparent, summarizeArgs, summarizeResult, type ToolCallRecord } from "../domain/tool-call.js";
import { enumParams } from "./enum-params.js";
import type { ToolResult } from "./types.js";

// The 2026-07-28 envelope key that names the client; a legacy request has no envelope.
const CLIENT_INFO = "io.modelcontextprotocol/clientInfo";
const envelopeClient = z.object({ [CLIENT_INFO]: z.object({ name: z.string() }) });

/** Writes the `tool call` line of every tool execution; resources and prompts pass through untouched. */
@Injectable()
export class ToolCallInterceptor implements NestInterceptor<ToolResult, ToolResult> {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(SERVER_LOG) private readonly log: ServerLog,
    @Inject(McpRegistry) private readonly registry: McpRegistry,
  ) {}

  // Per tool, once: the schema does not change while the server runs.
  readonly #enumKeys = new Map<string, ReadonlySet<string>>();

  intercept(context: ExecutionContext, next: CallHandler<ToolResult>): Observable<ToolResult> {
    const mcp = context.getType<McpContextType>() === "mcp" ? McpExecutionContext.create(context) : undefined;
    if (mcp?.getKind() !== "tool") return next.handle();
    const ctx = mcp.getContext();
    const base = callContext(ctx);
    const args = summarizeArgs(mcp.getInput(), this.#enumKeysOf(ctx.name));
    if (args !== undefined) base.args = args;
    // next.handle() is called inside withCall, so the handler's own lines carry this call's id.
    return from(this.log.withCall(ctx.name, () => this.#run(next, base)));
  }

  #enumKeysOf(tool: string): ReadonlySet<string> {
    let keys = this.#enumKeys.get(tool);
    if (keys === undefined) {
      keys = enumParams(this.registry.tools.find((t) => t.name === tool)?.inputSchema);
      this.#enumKeys.set(tool, keys);
    }
    return keys;
  }

  async #run(next: CallHandler<ToolResult>, base: CallContext): Promise<ToolResult> {
    const started = performance.now();
    const durationMs = (): number => Math.round(performance.now() - started);
    try {
      const result = await lastValueFrom(next.handle());
      this.log.toolCallEnded(closingRecord(base, { durationMs: durationMs(), ...summarizeResult(result) }));
      return result;
    } catch (error) {
      const stack = error instanceof Error && error.stack !== undefined ? error.stack : String(error);
      this.log.toolCallEnded(
        closingRecord(base, { durationMs: durationMs(), isError: true, errorCode: "internal", stack }),
      );
      throw error;
    }
  }
}

type CallContext = Pick<ToolCallRecord, "rpcId" | "traceId" | "parentSpanId" | "client" | "args">;

// What @nestjs/mcp 0.0.4 exposes: the JSON-RPC id and `_meta` on both eras, the client's name only
// in the 2026-07-28 envelope (the legacy `initialize` clientInfo is not reachable from a call).
function callContext(ctx: McpContext): CallContext {
  const req = ctx.server.mcpReq;
  const traceparent = req._meta?.["traceparent"];
  const out: CallContext = {
    rpcId: req.id,
    ...parseTraceparent(typeof traceparent === "string" ? traceparent : undefined),
  };
  // The SDK types the envelope as `{}` (2.4.0), so it is parsed for the one key read here.
  const envelope = envelopeClient.safeParse(req.envelope);
  if (envelope.success) out.client = envelope.data[CLIENT_INFO].name;
  return out;
}

// Outcome first, then the call's context, then the arguments last: the order an agent reads it in.
function closingRecord(base: CallContext, outcome: ToolCallRecord): ToolCallRecord {
  return { ...outcome, ...base };
}
