// ProcessRecord (#386): what one server process has seen that calibre_status reports (ADR-0020), its
// Recent errors and Content Server retry counts. Kept once here; the JSON-lines Server log and its
// fake each own one and forward every event to it.
import type { RetryCounts } from "../content-server/content-server-retry.js";
import {
  faultOf,
  recordFault,
  recordRejectedResult,
  type RecentErrorGroup,
  type ServerSnapshot,
} from "./recent-errors.js";
import type { ToolCallRecord } from "./tool-call.js";
import type { ResultRejected } from "./sdk-rejections.js";

/** The part of the Server log snapshot the Process record answers. */
export type ProcessRecordSnapshot = Pick<ServerSnapshot, "contentServerRetries" | "recentErrors">;

/** Server log events in, Recent errors and retry counts out. */
export interface ProcessRecord {
  /** A tool call ended; `tool` is the call in scope, undefined outside any. */
  toolCallEnded(tool: string | undefined, record: Pick<ToolCallRecord, "isError" | "errorCode" | "libraryId">): void;
  /** A Content Server request failed and will be tried again. */
  contentServerRetry(): void;
  /** A Content Server request ran out of attempts or time. */
  contentServerGaveUp(): void;
  /** The SDK refused a result against our own output schema. */
  resultRejected(event: ResultRejected): void;
  /** A copy of what the record holds now. */
  snapshot(): ProcessRecordSnapshot;
}

/** An empty record; `now` dates each event. */
export function createProcessRecord(now: () => Date): ProcessRecord {
  let recentErrors: RecentErrorGroup[] = [];
  const counts: RetryCounts = { retries: 0, gaveUps: 0 };
  const retryEvent = (kind: "retries" | "gaveUps"): void => {
    counts[kind] += 1;
    counts.lastAt = now().toISOString();
  };
  return {
    toolCallEnded: (tool, record) => {
      // Only the interceptor ends calls, always inside withCall; without a scope there is no tool to group by.
      const fault = tool !== undefined && faultOf(tool, record, now().toISOString());
      if (fault) recentErrors = recordFault(recentErrors, fault);
    },
    contentServerRetry: () => retryEvent("retries"),
    contentServerGaveUp: () => retryEvent("gaveUps"),
    resultRejected: (event) => {
      recentErrors = recordRejectedResult(recentErrors, event, now());
    },
    snapshot: () => ({ contentServerRetries: { ...counts }, recentErrors: [...recentErrors] }),
  };
}
