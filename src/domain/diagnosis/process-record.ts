// The Process record (ADR-0020): what one server process has seen that calibre_status reports, its
// Recent errors and Content Server retry counts. Kept once here; the JSON-lines Server log and its
// fake each own one and forward every event to it.
import type { ServerSnapshot } from "./recent-errors.js";
import type { ToolCallRecord } from "./tool-call.js";
import type { ResultRejected } from "./wire-frames.js";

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
  const notImplemented = (): never => {
    throw new Error(`not implemented (${String(now)})`);
  };
  return {
    toolCallEnded: notImplemented,
    contentServerRetry: notImplemented,
    contentServerGaveUp: notImplemented,
    resultRejected: notImplemented,
    snapshot: notImplemented,
  };
}
