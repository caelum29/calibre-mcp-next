// SDK-free contracts at the registration seam. These structurally mirror the SDK's
// CallToolResult / ToolAnnotations so tool modules never import the MCP SDK; only
// src/server.ts crosses the seam (test/architecture.test.ts enforces it). Hand-written on
// purpose: a re-export from the SDK would pull it into every tool module.
import type { z } from "zod";
import type { RuntimeInfo } from "../app/ports.js";
import type { JsonObject } from "../domain/json.js";
import type { ProtocolEra } from "../domain/protocol-era.js";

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

/** Structural match of the SDK ToolAnnotations. */
export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** Everything a handler may use, wired once per server instance in src/server.ts. */
export interface ToolDeps {
  runtime: RuntimeInfo;
}

/** Per-call facts the seam knows and handlers may need. */
export interface ToolContext {
  protocolEra: ProtocolEra;
}

/** Raw Zod shape; src/server.ts wraps it in z.object() for the SDK's Standard Schema API. */
export type ZodShape = Record<string, z.ZodType>;

export interface ToolDescriptor {
  name: string;
  title: string;
  description: string;
  inputSchema: ZodShape;
  outputSchema?: ZodShape;
  annotations: ToolAnnotations;
  handler(args: unknown, deps: ToolDeps, ctx: ToolContext): Promise<ToolResult>;
}
