// SDK-free result contract. ToolResult structurally mirrors the SDK's CallToolResult, so tool
// modules never import the MCP SDK: @nestjs/mcp passes a returned CallToolResult through as it is
// (test/architecture.test.ts keeps the SDK out of src/). Hand-written on purpose.
import type { JsonObject } from "../../domain/kernel/json.js";

export interface TextBlock {
  type: "text";
  text: string;
}

/** Structural match of the SDK CallToolResult. */
export interface ToolResult {
  /** Always non-empty, and always carries what the model must act on: clients may drop structuredContent. */
  content: TextBlock[];
  structuredContent?: JsonObject;
  isError?: boolean;
}
