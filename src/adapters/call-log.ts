// Tool call arguments summary and W3C traceparent parsing, ported unchanged from the Old server's
// src/call-log.ts at dfe9a8e (ADR-0017). The calibredb argv helpers and the withCallLog wrapper are
// not ported: no calibredb here (ADR-0002), and an interceptor replaces the wrapper (ADR-0020).

import { capArray } from "../domain/log-record.js";

const ARG_STRING_MAX = 120;
// A top-level `query` is the agent's own search text, bounded by most tools' schemas at 512; a longer one logs as its length (#627).
const QUERY_ARG_MAX = 512;
const ARG_ARRAY_MAX = 10;

/**
 * Content-free view of tool args: numbers/booleans as-is, short strings verbatim (ids, queries,
 * modes), longer strings as their length only — those are free text (a `comments` edit, a
 * description) that a log must not carry. Arrays keep the first few primitives, nested
 * objects shrink to their key names.
 */
export function summarizeArgs(args: unknown): Record<string, unknown> | undefined {
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    // queries are exempt from the free-text cap: real agent query shapes are what the log is read for
    out[k] = k === "query" && typeof v === "string" && v.length <= QUERY_ARG_MAX ? v : summarizeValue(v);
  }
  return Object.keys(out).length ? out : undefined;
}

function summarizeValue(v: unknown): unknown {
  if (typeof v === "string") return v.length > ARG_STRING_MAX ? `[text, ${v.length} chars]` : v;
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    return capArray(v, ARG_ARRAY_MAX, (x) => (x !== null && typeof x === "object" ? "{…}" : summarizeValue(x)));
  }
  return { keys: Object.keys(v) };
}

// W3C Trace Context Level 1 (Recommendation 2021-11-23): every field is lowercase hex (§3.2.2);
// version ff is forbidden (§3.2.2.1); version 00 is exactly the three fields (§3.2.2.2); a higher
// version is parsed by its known fields, anything after the flags' trailing dash ignored (§3.2.4).
const TRACEPARENT = /^([\da-f]{2})-([\da-f]{32})-([\da-f]{16})-[\da-f]{2}(-.*)?$/;

/**
 * traceId + parentSpanId from a W3C traceparent; nothing for a missing or invalid one.
 * tracestate and baggage are never logged: vendor-opaque or user data (spec §6 privacy).
 */
export function parseTraceparent(tp: string | undefined): { traceId?: string; parentSpanId?: string } {
  const m = tp === undefined ? null : TRACEPARENT.exec(tp.trim());
  if (!m) return {};
  const [, version, traceId, parentSpanId, rest] = m;
  if (version === "ff" || (version === "00" && rest !== undefined)) return {};
  // all-zero ids are invalid (§3.2.2.3, §3.2.2.4)
  if (/^0+$/.test(traceId!) || /^0+$/.test(parentSpanId!)) return {};
  return { traceId, parentSpanId };
}
