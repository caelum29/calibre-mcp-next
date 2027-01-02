// SDK-free result contract. ToolResult structurally mirrors the SDK's CallToolResult, so tool
// modules never import the MCP SDK: @nestjs/mcp passes a returned CallToolResult through as it is
// (test/architecture.test.ts keeps the SDK out of src/). Hand-written on purpose.
import type { JsonObject } from "../../domain/kernel/json.js";

export interface TextBlock {
  type: "text";
  text: string;
}

/** An image, base64-encoded: a cover a Widget shows (#24) or the model asked for (#474). */
export interface ImageBlock {
  type: "image";
  data: string;
  mimeType: string;
}

/**
 * A file embedded in a result for the Reader (ADR-0051): a chunk of its PDF, base64-encoded, or the
 * text its header and sidebar are drawn from (#716).
 */
export interface ResourceBlock {
  type: "resource";
  resource: { uri: string; mimeType: string } & ({ blob: string } | { text: string });
}

/** What may follow the first text block of a result. */
export type AfterBlock = TextBlock | ImageBlock | ResourceBlock;

/** Structural match of the SDK CallToolResult. */
export interface ToolResult {
  /**
   * Always non-empty, and always starts with the text block that carries what the model must act on:
   * clients may drop structuredContent. A Widget's app-only tool adds images or a file's bytes after it,
   * calibre_get_book the cover image asked for (#474), and calibre_get_figures its images, each after a
   * text block with its name.
   */
  content: [TextBlock, ...AfterBlock[]];
  structuredContent?: JsonObject;
  isError?: boolean;
}

/** One yes/no question of a form, as the restricted elicitation schema allows it. */
export interface BooleanQuestion {
  type: "boolean";
  title: string;
  description: string;
  default: boolean;
}

/** An embedded form-mode `elicitation/create` request (MCP 2026-07-28), as the SDK's `inputRequired.elicit` builds it. */
export interface FormElicitation {
  method: "elicitation/create";
  params: {
    mode: "form";
    message: string;
    requestedSchema: {
      type: "object";
      properties: Record<string, BooleanQuestion>;
      required: string[];
    };
  };
}

/**
 * Structural match of the SDK InputRequiredResult (ADR-0034): `@nestjs/mcp` passes any value with
 * `resultType: "input_required"` through; the client answers the requests and repeats the call with
 * `requestState` echoed back.
 */
export interface InputRequiredResult {
  resultType: "input_required";
  inputRequests: Record<string, FormElicitation>;
  requestState: string;
}
