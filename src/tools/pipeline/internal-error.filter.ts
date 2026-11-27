// Safety net for tool calls. Handlers return errors as results (toolError); a throw that reaches
// here is a bug, and the model gets an `[internal]` result instead of the bare "Internal server
// error" @nestjs/mcp would send. ToolCallInterceptor has already logged it, with its duration: a bug
// is logged once (ADR-0020). Resources and prompts keep the module's handling.
import { Catch, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { McpExecutionContext, type McpContextType } from "@nestjs/mcp";
import { toolError } from "../kit/result.js";
import type { ToolResult } from "../kit/types.js";

/** Turns a throw that escapes a tool handler into an `[internal]` result; a throw here is a bug. */
@Catch()
export class InternalErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): ToolResult {
    const mcp = host.getType<McpContextType>() === "mcp" ? McpExecutionContext.create(host) : undefined;
    if (mcp?.getKind() !== "tool") throw exception;
    const { name } = mcp.getContext();
    return toolError("internal", `${name} failed unexpectedly; retry once, then report the bug.`);
  }
}
