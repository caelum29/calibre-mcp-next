// Logs what the SDK refuses before or after the Nest callback (ADR-0020): arguments its schema does not
// take, our own broken structuredContent, an unknown tool. Middleware around tools/call sees the
// client's arguments and the SDK's answer, which no interceptor or filter does; it changes neither.
import {
  isCallToolResult,
  ProtocolError,
  type RequestId,
  type Result,
  type ServerExtension,
} from "@modelcontextprotocol/server";
import type { ToolSchemas } from "../../app/ports/log.js";
import type { RejectionEvents } from "../../domain/diagnosis/sdk-rejections.js";
import { summarizeArgs } from "../../domain/diagnosis/tool-call.js";

/** How @modelcontextprotocol/server 2.5.0 words its rejections; test/contracts/sdk-rejections.test.ts pins them. */
export const SDK_REJECTION = {
  arguments: "Input validation error: Invalid arguments for tool ",
  result: "Output validation error: Invalid structured content for tool ",
  unknownToolCode: -32_602,
} as const;

/** What the middleware reads from the application, looked up only when there is something to report. */
export interface RejectionPorts {
  log(): RejectionEvents;
  schemas(): ToolSchemas;
}

interface Call {
  tool: string;
  rpcId: RequestId;
  /** As the client sent them: the middleware runs before validation. */
  args: unknown;
}

/** Reports the SDK's rejections of a tools/call to the Server log, on every server instance. */
export function sdkRejectionsExtension(ports: RejectionPorts): ServerExtension {
  return {
    id: "io.github.caelum29/sdk-rejections",
    setup: (ctx) => {
      ctx.use("tools/call", async (request, context, next) => {
        const tool = request.params?.["name"];
        // params are not validated yet: without a name there is nothing to report
        if (typeof tool !== "string") return next(request, context);
        const call: Call = { tool, rpcId: context.mcpReq.id, args: request.params?.["arguments"] };
        let result: Result;
        try {
          result = await next(request, context);
        } catch (error) {
          if (isUnknownTool(error, tool)) safely(() => ports.log().unknownTool({ tool, rpcId: call.rpcId }));
          throw error;
        }
        safely(() => reportRejected(ports, call, result));
        return result;
      });
    },
  };
}

// A log that fails costs one record, never the call's answer.
function safely(report: () => void): void {
  try {
    report();
  } catch {
    // dropped on purpose
  }
}

const isUnknownTool = (error: unknown, tool: string): boolean =>
  error instanceof ProtocolError &&
  error.code === SDK_REJECTION.unknownToolCode &&
  error.message === `Tool ${tool} not found`;

function reportRejected(ports: RejectionPorts, { tool, rpcId, args }: Call, result: Result): void {
  const text = errorText(result);
  if (text === undefined) return;
  for (const [refused, event] of [
    [SDK_REJECTION.arguments, "argumentsRejected"],
    [SDK_REJECTION.result, "resultRejected"],
  ] as const) {
    const prefix = `${refused}${tool}: `;
    if (!text.startsWith(prefix)) continue;
    const summary = summarizeArgs(args, ports.schemas().enumKeys(tool));
    ports.log()[event]({ tool, rpcId, ...splitPath(text.slice(prefix.length)), ...(summary && { args: summary }) });
  }
}

// The first text block of an isError result, the only place the SDK words its refusal.
function errorText(result: Result): string | undefined {
  // checked first: a success can carry a Book's text, not worth parsing
  if (result["isError"] !== true || !isCallToolResult(result)) return undefined;
  const first = result.content[0];
  return first?.type === "text" ? first.text : undefined;
}

// `<path>: <message>`; a refusal of the whole object has no path.
function splitPath(rest: string): { path: string; error: string } {
  const at = rest.indexOf(": ");
  return at === -1 ? { path: "", error: rest } : { path: rest.slice(0, at), error: rest.slice(at + 2) };
}
