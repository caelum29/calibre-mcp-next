// What the Server log records when the SDK refuses a tools/call itself, before or after the Nest
// callback (ADR-0020); src/tools/extensions/sdk-rejections.ts recognises and reports them.
import type { JsonObject } from "../kernel/json.js";

/** The SDK refused a call's arguments before the Nest callback ran. */
export interface ArgumentsRejected {
  tool: string;
  rpcId: string | number;
  /** The schema error path, as the SDK names it. */
  path: string;
  error: string;
  /** The arguments summary (never raw values of free text). */
  args?: JsonObject;
}

/** The SDK refused a result's structuredContent after the Nest callback: a bug of ours. */
export type ResultRejected = ArgumentsRejected;

/** A call named a tool this server does not have. */
export interface UnknownTool {
  tool: string;
  rpcId: string | number;
}

/** What is reported about the SDK's rejections. */
export interface RejectionEvents {
  argumentsRejected(event: ArgumentsRejected): void;
  resultRejected(event: ResultRejected): void;
  unknownTool(event: UnknownTool): void;
}
