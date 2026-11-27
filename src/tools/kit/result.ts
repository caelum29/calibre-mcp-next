// Builders for ToolResult. Handlers return errors as results, never throw them: the model
// reads `message` and decides its next step from it and from `code`.
import type { ErrorCode } from "../../domain/kernel/error-codes.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { ToolResult } from "./types.js";

export function toolOk(text: string, structuredContent: JsonObject): ToolResult {
  return { content: [{ type: "text", text }], structuredContent };
}

export function toolError(code: ErrorCode, message: string): ToolResult {
  return { content: [{ type: "text", text: `[${code}] ${message}` }], isError: true };
}
