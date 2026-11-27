// The Server log record (ADR-0020), ported from the Old server's src/logging.ts: bounded values
// with visible truncation markers, the home directory as `~`, the level filter, and one-line
// serialisation in the fixed key order agents read. Pure: the log adapter passes the home directory in.
import type { JsonObject, JsonValue } from "../kernel/json.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Cap on a logged string, with a `…(+N chars)` marker past it. 512 = the schema cap of a `query` in
 * most tools, so a maximum-length one reaches the file whole (Old #627).
 */
export const STRING_MAX = 512;
const ARRAY_MAX = 20;
const DEPTH_MAX = 4;
const STACK_FRAMES = 6;

/** One Server log line. Field order is the serialised key order: `ts lvl msg` always come first. */
export interface LogRecord {
  ts: string;
  lvl: LogLevel;
  msg: string;
  pid: number;
  client?: string;
  tool?: string;
  call?: string;
  /** Event fields; bounded on write, so any object (Errors included) is safe here. */
  meta?: object | undefined;
}

/** Parse CALIBRE_MCP_LOG_LEVEL tolerantly; anything unknown falls back to info. */
export function parseLevel(v: string | undefined): LogLevel {
  const t = v?.trim().toLowerCase();
  return t === "debug" || t === "info" || t === "warn" || t === "error" ? t : "info";
}

/** Whether a line at `lvl` is written when the minimum level is `min`. */
export function levelEnabled(lvl: LogLevel, min: LogLevel): boolean {
  return LEVEL_RANK[lvl] >= LEVEL_RANK[min];
}

// One truncation marker format everywhere, so agents can grep a single pattern.
/** Cut `s` to `max` chars with a `…(+N chars)` tail. */
export function capString(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…(+${s.length - max} chars)` : s;
}

/** Keep the first `max` items (mapped) and append a `…(+N items)` marker when cut. */
export function capArray<T>(a: readonly T[], max: number, map: (x: T) => JsonValue): JsonValue[] {
  const head = a.slice(0, max).map(map);
  return a.length > max ? [...head, `…(+${a.length - max} items)`] : head;
}

/**
 * Bound a value for a log line: long strings and arrays capped, Errors flattened to
 * {name, message, stack (first frames)} — JSON.stringify(Error) is `{}`. Agents read logs
 * through a context window, so one runaway field must not eat it. `home` is written as `~`.
 */
export function boundValue(value: unknown, home = ""): JsonValue | undefined {
  return bound(value, home, 0);
}

function bound(value: unknown, home: string, depth: number): JsonValue | undefined {
  if (typeof value === "string") return capString(redactHome(value, home), STRING_MAX);
  if (typeof value === "number" || typeof value === "boolean" || value === null) return value;
  if (typeof value === "bigint") return value.toString();
  // undefined, functions and symbols have no JSON form: the field is left out.
  if (typeof value !== "object") return undefined;
  if (value instanceof Error) return boundError(value, home, depth);
  if (depth >= DEPTH_MAX) return "[depth limit]";
  if (Array.isArray(value)) return capArray(value, ARRAY_MAX, (v) => bound(v, home, depth + 1) ?? null);
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value)) {
    const b = k === "stack" && typeof v === "string" ? trimStack(v, home) : bound(v, home, depth + 1);
    if (b !== undefined) out[k] = b;
  }
  return out;
}

function boundError(err: Error, home: string, depth: number): JsonObject {
  const out: JsonObject = { name: err.name, message: bound(err.message, home, depth + 1) ?? "" };
  if (err.stack) out["stack"] = trimStack(err.stack, home);
  return out;
}

// The user's home path is PII-ish and pure noise for diagnosis — `~` says the same.
// Only at a path boundary: with home `/Users/ab`, the sibling `/Users/abc` is someone else's dir.
/** `s` with the home directory written as `~`, only where a path boundary follows it. */
export function redactHome(s: string, home: string): string {
  if (home.length <= 1 || !s.includes(home)) return s;
  let out = "";
  let from = 0;
  for (let at = s.indexOf(home); at !== -1; at = s.indexOf(home, at + home.length)) {
    if (PATH_NAME_CHAR.test(s.charAt(at + home.length))) continue;
    out += `${s.slice(from, at)}~`;
    from = at + home.length;
  }
  return out + s.slice(from);
}

// A char that could continue a directory name; anything else (`/`, quote, space, end) is a boundary.
const PATH_NAME_CHAR = /^[\w.+@%~-]$/;

// Frames past the first few are node internals — noise for diagnosis.
function trimStack(stack: string, home: string): string {
  const lines = redactHome(stack, home).split("\n");
  const kept = lines.slice(0, STACK_FRAMES + 1).map((l) => l.trim());
  return lines.length > kept.length ? `${kept.join(" | ")} | …` : kept.join(" | ");
}

/**
 * Serialise a record to one line (no trailing newline), keys in the order `ts lvl msg pid client
 * tool call meta`, unset ones left out. `msg` and `meta` are bounded to plain JSON first, so
 * serialising cannot throw.
 */
export function formatRecord(rec: LogRecord, home: string): string {
  const meta = rec.meta === undefined ? undefined : boundValue(rec.meta, home);
  // Insertion order is the key order; unset optional fields are never added, so never null.
  const ordered: JsonObject = {
    ts: rec.ts,
    lvl: rec.lvl,
    msg: capString(redactHome(rec.msg, home), STRING_MAX),
    pid: rec.pid,
  };
  for (const key of ["client", "tool", "call"] as const) {
    const v = rec[key];
    if (v !== undefined) ordered[key] = v;
  }
  if (meta !== undefined) ordered["meta"] = meta;
  // JSON escapes \n and \r but not U+2028/U+2029, which some readers split lines on.
  return JSON.stringify(ordered)
    .replaceAll("\u2028", String.raw`\u2028`)
    .replaceAll("\u2029", String.raw`\u2029`);
}
