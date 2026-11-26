// Bounded log values, ported unchanged from the Old server's src/logging.ts (ADR-0017): caps,
// truncation markers, home directory as `~`, and the log level parser. Adapted in the next commits.

import { homedir } from "node:os";

export type Level = "debug" | "info" | "warn" | "error";

// 512 = the schema cap of a `query` in most tools, so a maximum-length one reaches the file whole (#627)
const STRING_MAX = 512;
const ARRAY_MAX = 20;
const DEPTH_MAX = 4;
const STACK_FRAMES = 6;

/** Parse CALIBRE_MCP_LOG_LEVEL tolerantly; anything unknown falls back to info. */
export function parseLevel(v: string | undefined): Level {
  const t = v?.trim().toLowerCase();
  return t === "debug" || t === "info" || t === "warn" || t === "error" ? t : "info";
}

// One truncation marker format everywhere, so agents can grep a single pattern.
/** Cut `s` to `max` chars with a `…(+N chars)` tail. */
export function capString(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…(+${s.length - max} chars)` : s;
}

/** Keep the first `max` items (mapped) and append a `…(+N items)` marker when cut. */
export function capArray<T>(a: readonly T[], max: number, map: (x: T) => unknown): unknown[] {
  const head = a.slice(0, max).map(map);
  return a.length > max ? [...head, `…(+${a.length - max} items)`] : head;
}

/**
 * Bound a value for a log line: long strings and arrays capped, Errors flattened to
 * {name, message, stack (first frames)} — JSON.stringify(Error) is `{}`. Agents read logs
 * through a context window, so one runaway field must not eat it.
 */
export function boundValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return capString(redactHome(value), STRING_MAX);
  if (value === null || typeof value !== "object") {
    return typeof value === "bigint" ? value.toString() : value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: boundValue(value.message, depth + 1),
      ...(value.stack ? { stack: trimStack(value.stack) } : {}),
    };
  }
  if (depth >= DEPTH_MAX) return "[depth limit]";
  if (Array.isArray(value)) return capArray(value, ARRAY_MAX, (v) => boundValue(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    out[k] = k === "stack" && typeof v === "string" ? trimStack(v) : boundValue(v, depth + 1);
  }
  return out;
}

const HOME = homedir();

// The user's home path is PII-ish and pure noise for diagnosis — `~` says the same.
function redactHome(s: string): string {
  return HOME.length > 1 && s.includes(HOME) ? s.split(HOME).join("~") : s;
}

// Frames past the first few are node internals — noise for diagnosis.
function trimStack(stack: string): string {
  const lines = redactHome(stack).split("\n");
  const kept = lines.slice(0, STACK_FRAMES + 1).map((l) => l.trim());
  return lines.length > kept.length ? `${kept.join(" | ")} | …` : kept.join(" | ");
}
