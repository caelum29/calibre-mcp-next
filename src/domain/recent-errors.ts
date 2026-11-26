// Recent errors (ADR-0020, GLOSSARY): the Server faults one server process has seen, grouped by tool,
// error code and Library ID, so calibre_status tells "Calibre was flaky ten minutes ago" from "this is
// the first failure". Pure: the log adapter feeds it, the status reads it.
import type { RetryCounts } from "./content-server-retry.js";
import { isServerFault, type ToolCallRecord } from "./tool-call.js";
import type { ResultRejected } from "./wire-frames.js";

/** Groups kept: enough for a session's distinct faults, small enough to read in a status. */
export const RECENT_ERRORS_MAX = 20;

// Type aliases, not interfaces: they travel as structuredContent, which must be plain JSON objects.
/** One group of repeated Server faults. Book ids are never part of it. */
export type RecentErrorGroup = {
  tool: string;
  errorCode: string;
  /** null when the call named no Library and its result none either. */
  libraryId: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
};

/** One Server fault, as it enters the ring. */
export interface FaultEvent {
  tool: string;
  errorCode: string;
  libraryId: string | null;
  at: string;
}

/** What the Server log tells calibre_status about this process. */
export type ServerSnapshot = {
  pid: number;
  uptimeMs: number;
  /** Today's log file; null without a file sink or when it broke. */
  logFile: string | null;
  contentServerRetries: RetryCounts;
  /** Most recently seen first. */
  recentErrors: RecentErrorGroup[];
};

/**
 * Add a fault to the ring, most recently seen first: a repeat counts in its group and moves it to the
 * front; a new group past 20 evicts the least recently seen.
 */
export function recordFault(groups: readonly RecentErrorGroup[], event: FaultEvent): RecentErrorGroup[] {
  const { at, ...key } = event;
  const same = (g: RecentErrorGroup): boolean =>
    g.tool === key.tool && g.errorCode === key.errorCode && g.libraryId === key.libraryId;
  const previous = groups.find(same);
  const group: RecentErrorGroup = previous
    ? { ...previous, count: previous.count + 1, lastAt: at }
    : { ...key, count: 1, firstAt: at, lastAt: at };
  return [group, ...groups.filter((g) => !same(g))].slice(0, RECENT_ERRORS_MAX);
}

/** The Server fault a finished tool call is, if it is one. */
export function faultOf(
  tool: string,
  record: Pick<ToolCallRecord, "isError" | "errorCode" | "libraryId" | "args" | "bookIds">,
  at: string,
): FaultEvent | undefined {
  if (!record.isError || record.errorCode === undefined || !isServerFault(record.errorCode)) return undefined;
  // A failed call's result rarely names its Library; the `library` argument it was given does.
  const library = record.args?.["library"];
  const libraryId = record.libraryId ?? (typeof library === "string" ? library : null);
  return { tool, errorCode: record.errorCode, libraryId, at };
}

/** A result the SDK refused against our own output schema is a bug: an `internal` fault of its tool. */
export function recordRejectedResult(
  groups: readonly RecentErrorGroup[],
  event: ResultRejected,
  at: Date,
): RecentErrorGroup[] {
  const record: Pick<ToolCallRecord, "isError" | "errorCode" | "args"> = { isError: true, errorCode: "internal" };
  if (event.args !== undefined) record.args = event.args;
  const fault = faultOf(event.tool, record, at.toISOString());
  return fault === undefined ? [...groups] : recordFault(groups, fault);
}
