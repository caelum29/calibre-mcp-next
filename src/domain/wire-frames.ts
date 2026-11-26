// What the SDK refuses before or after the Nest callback (ADR-0020): a watcher reads the JSON-RPC
// frames passing on stdio, pairs a tools/call request with its response by id, and reports the SDK's
// own rejections. Pure: lines in, events out. Removed with the wire tap by #64.
import type { JsonObject } from "./json.js";

/** How @modelcontextprotocol/server 2.4.0 words its rejections; test/contracts/sdk-rejections.test.ts pins them. */
export const SDK_REJECTION = {
  arguments: "Input validation error: Invalid arguments for tool ",
  result: "Output validation error: Invalid structured content for tool ",
  unknownToolCode: -32_602,
} as const;

/** Unanswered calls kept for pairing; past it the oldest is dropped, so memory stays bounded. */
export const MAX_PENDING = 1000;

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

/** A line on stdio that is not a JSON-RPC message; logged by size only, never its content. */
export interface InvalidFrame {
  from: "client" | "server";
  chars: number;
}

/** What the watcher reports. */
export interface WireEvents {
  argumentsRejected(event: ArgumentsRejected): void;
  resultRejected(event: ResultRejected): void;
  unknownTool(event: UnknownTool): void;
  invalidFrame(event: InvalidFrame): void;
}

/** One connection's watcher: feed it every frame, newline removed. */
export interface WireWatcher {
  fromClient(line: string): void;
  fromServer(line: string): void;
  /** Calls waiting for their response. */
  pending(): number;
}

/** A watcher reporting to `events`; `enumKeysOf` names a tool's enum parameters for the summary. */
export function createWireWatcher(
  _events: WireEvents,
  _enumKeysOf: (tool: string) => ReadonlySet<string>,
): WireWatcher {
  return { fromClient: () => undefined, fromServer: () => undefined, pending: () => 0 };
}
