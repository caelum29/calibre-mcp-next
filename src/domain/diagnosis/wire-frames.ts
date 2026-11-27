// What the SDK refuses before or after the Nest callback (ADR-0020): a watcher reads the JSON-RPC
// frames passing on stdio, pairs a tools/call request with its response by id, and reports the SDK's
// own rejections. Pure: lines in, events out. Removed with the wire tap by #64.
import type { JsonObject, JsonValue } from "../kernel/json.js";
import { summarizeArgs } from "./tool-call.js";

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

// The summary, not the raw arguments: a waiting call holds a few short values, never a Book's worth.
interface PendingCall {
  tool: string;
  args: JsonObject | undefined;
}

/** A watcher reporting to `events`; `enumKeysOf` names a tool's enum parameters for the summary. */
export function createWireWatcher(events: WireEvents, enumKeysOf: (tool: string) => ReadonlySet<string>): WireWatcher {
  // Insertion order is age order, so the first key is the one to drop at the cap.
  const pending = new Map<string | number, PendingCall>();
  return {
    fromClient(line) {
      if (line.trim() === "") return; // the stdio transport skips blank lines too
      const frame = parseFrame(line);
      if (frame === undefined) return events.invalidFrame({ from: "client", chars: line.length });
      const call = toolCall(frame);
      if (call === undefined) return;
      pending.delete(call.id);
      pending.set(call.id, { tool: call.tool, args: summarizeArgs(call.args, enumKeysOf(call.tool)) });
      // Insertion order is age order: the first key is the oldest call.
      for (const oldest of pending.keys()) {
        if (pending.size <= MAX_PENDING) break;
        pending.delete(oldest);
      }
    },
    fromServer(line) {
      if (line.trim() === "") return;
      const frame = parseFrame(line);
      if (frame === undefined) return events.invalidFrame({ from: "server", chars: line.length });
      const id = frame["id"];
      if (typeof id !== "string" && typeof id !== "number") return;
      const call = pending.get(id);
      if (call === undefined) return;
      pending.delete(id);
      report(events, { ...call, rpcId: id }, frame);
    },
    pending: () => pending.size,
  };
}

interface Answered extends PendingCall {
  rpcId: string | number;
}

function report(events: WireEvents, call: Answered, frame: Fields): void {
  const { tool, rpcId } = call;
  const error = frame["error"];
  if (isFields(error)) {
    // The SDK's own answer to an unknown tool; any other error is not the tap's to report.
    if (error["code"] === SDK_REJECTION.unknownToolCode && error["message"] === `Tool ${tool} not found`) {
      events.unknownTool({ tool, rpcId });
    }
    return;
  }
  const text = rejectionText(frame["result"]);
  if (text === undefined) return;
  for (const [prefix, emit] of [
    [SDK_REJECTION.arguments, events.argumentsRejected.bind(events)],
    [SDK_REJECTION.result, events.resultRejected.bind(events)],
  ] as const) {
    const rest = text.startsWith(`${prefix}${tool}: `) ? text.slice(prefix.length + tool.length + 2) : undefined;
    if (rest === undefined) continue;
    const event: ArgumentsRejected = { tool, rpcId, ...splitPath(rest) };
    if (call.args !== undefined) event.args = call.args;
    emit(event);
    return;
  }
}

// `<path>: <message>`; a refusal of the whole object has no path.
function splitPath(rest: string): { path: string; error: string } {
  const at = rest.indexOf(": ");
  return at === -1 ? { path: "", error: rest } : { path: rest.slice(0, at), error: rest.slice(at + 2) };
}

// The first text block of an isError result, the only place the SDK words its refusal.
function rejectionText(result: JsonValue | undefined): string | undefined {
  if (!isFields(result) || result["isError"] !== true || !Array.isArray(result["content"])) return undefined;
  const first = result["content"][0];
  return isFields(first) && typeof first["text"] === "string" ? first["text"] : undefined;
}

function toolCall(frame: Fields): { id: string | number; tool: string; args: JsonValue | undefined } | undefined {
  const id = frame["id"];
  const params = frame["params"];
  if (frame["method"] !== "tools/call" || (typeof id !== "string" && typeof id !== "number")) return undefined;
  if (!isFields(params) || typeof params["name"] !== "string") return undefined;
  return { id, tool: params["name"], args: params["arguments"] };
}

// Frames are parsed JSON, so every value is a JSON value.
type Fields = JsonObject;

// A JSON-RPC 2.0 message is an object with `"jsonrpc": "2.0"`; anything else on the wire is a broken frame.
function parseFrame(line: string): Fields | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return isFrameObject(value) && value["jsonrpc"] === "2.0" ? value : undefined;
  } catch {
    return undefined;
  }
}

function isFields(v: JsonValue | undefined): v is Fields {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// JSON.parse answers `any`: narrowed once here, at the boundary.
function isFrameObject(v: unknown): v is Fields {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
