// Safety net for tool calls. Handlers return errors as results (toolError); a throw that reaches
// here is a bug. It is logged, and the model gets an `[internal]` result instead of the bare
// "Internal server error" @nestjs/mcp would send. Resources and prompts keep the module's handling.
import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from "@nestjs/common";
import { McpExecutionContext, type McpContextType } from "@nestjs/mcp";
import { toolError } from "./result.js";
import type { ToolResult } from "./types.js";

@Catch()
export class InternalErrorFilter implements ExceptionFilter {
  private readonly log = new Logger("InternalErrorFilter");

  catch(exception: unknown, host: ArgumentsHost): ToolResult {
    const mcp = host.getType<McpContextType>() === "mcp" ? McpExecutionContext.create(host) : undefined;
    if (mcp?.getKind() !== "tool") throw exception;
    const { name } = mcp.getContext();
    this.log.error(`tool threw: ${name}`, exception instanceof Error ? exception.stack : String(exception));
    return toolError("internal", `${name} failed unexpectedly; retry once, then report the bug.`);
  }
}
