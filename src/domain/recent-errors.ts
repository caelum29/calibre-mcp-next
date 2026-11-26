// Recent errors (ADR-0020, GLOSSARY): the Server faults one server process has seen, grouped by tool,
// error code and Library ID, so calibre_status tells "Calibre was flaky ten minutes ago" from "this is
// the first failure". Pure: the log adapter feeds it, the status reads it.
import type { RetryCounts } from "./content-server-retry.js";
import type { ToolCallRecord } from "./tool-call.js";

/** One group of repeated Server faults. Book ids are never part of it. */
export interface RecentErrorGroup {
  tool: string;
  errorCode: string;
  /** null when the call named no Library and its result none either. */
  libraryId: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
}

/** One Server fault, as it enters the ring. */
export interface FaultEvent {
  tool: string;
  errorCode: string;
  libraryId: string | null;
  at: string;
}

/** What the Server log tells calibre_status about this process. */
export interface ServerSnapshot {
  pid: number;
  uptimeMs: number;
  /** Today's log file; null without a file sink or when it broke. */
  logFile: string | null;
  contentServerRetries: RetryCounts;
  /** Most recently seen first. */
  recentErrors: RecentErrorGroup[];
}

/** Add a fault to the ring; most recently seen first. */
export function recordFault(groups: readonly RecentErrorGroup[], _event: FaultEvent): RecentErrorGroup[] {
  return [...groups];
}

/** The Server fault a finished tool call is, if it is one. */
export function faultOf(
  _tool: string,
  _record: Pick<ToolCallRecord, "isError" | "errorCode" | "libraryId" | "args" | "bookIds">,
  _at: string,
): FaultEvent | undefined {
  return undefined;
}
