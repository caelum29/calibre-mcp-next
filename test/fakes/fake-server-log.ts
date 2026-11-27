// In-memory ServerLog (ADR-0020): keeps every `tool call` record with the tool and call it was
// attributed to, under the same contract as the JSON-lines adapter (test/contracts/server-log.contract.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerLog } from "../../src/app/ports/log.js";
import type { ContentServerRetry, RetryCounts } from "../../src/domain/content-server/content-server-retry.js";
import {
  faultOf,
  recordFault,
  recordRejectedResult,
  type RecentErrorGroup,
  type ServerSnapshot,
} from "../../src/domain/diagnosis/recent-errors.js";
import type {
  ArgumentsRejected,
  InvalidFrame,
  ResultRejected,
  UnknownTool,
} from "../../src/domain/diagnosis/wire-frames.js";
import type { ToolCallRecord } from "../../src/domain/diagnosis/tool-call.js";

/** One `tool call` record as the fake received it. */
export interface EndedRecord {
  tool: string | undefined;
  call: string | undefined;
  record: ToolCallRecord;
}

/** ServerLog that keeps records in memory; call ids are `call-1`, `call-2`, … in call order. */
export class FakeServerLog implements ServerLog {
  readonly #scope = new AsyncLocalStorage<{ tool: string; call: string }>();
  #calls = 0;
  /** Every `tool call` record, in order. */
  readonly ended: EndedRecord[] = [];
  /** Every `cs retry` event, in order. */
  readonly retries: ContentServerRetry[] = [];
  /** Every `cs gave up` event, in order. */
  readonly gaveUps: ContentServerRetry[] = [];
  #lastAt: string | undefined;
  #recentErrors: RecentErrorGroup[] = [];

  /** `now` dates events; `process` is what the snapshot reports about the process. */
  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly process: Pick<ServerSnapshot, "pid" | "uptimeMs" | "logFile"> = {
      pid: 1,
      uptimeMs: 0,
      logFile: null,
    },
  ) {}

  /** Run `fn` as one call, with its own scope. */
  withCall<T>(tool: string, fn: () => Promise<T>): Promise<T> {
    this.#calls += 1;
    return this.#scope.run({ tool, call: `call-${this.#calls}` }, fn);
  }

  /** Keep the record with the tool and call in scope. */
  toolCallEnded(record: ToolCallRecord): void {
    const scope = this.#scope.getStore();
    this.ended.push({ tool: scope?.tool, call: scope?.call, record });
    const fault = scope && faultOf(scope.tool, record, this.now().toISOString());
    if (fault) this.#recentErrors = recordFault(this.#recentErrors, fault);
  }

  /** Keep the retry event. */
  contentServerRetry(event: ContentServerRetry): void {
    this.retries.push(event);
    this.#lastAt = this.now().toISOString();
  }

  /** Keep the give-up event. */
  contentServerGaveUp(event: ContentServerRetry): void {
    this.gaveUps.push(event);
    this.#lastAt = this.now().toISOString();
  }

  /** Every wire event (#72), named as in the log, in order. */
  readonly wire: [string, unknown][] = [];

  /** Keep the event. */
  argumentsRejected(event: ArgumentsRejected): void {
    this.wire.push(["arguments rejected", event]);
  }

  /** Keep the event; a refused result is an `internal` fault, as in the real log. */
  resultRejected(event: ResultRejected): void {
    this.wire.push(["result rejected", event]);
    this.#recentErrors = recordRejectedResult(this.#recentErrors, event, this.now());
  }

  /** Keep the event. */
  unknownTool(event: UnknownTool): void {
    this.wire.push(["unknown tool", event]);
  }

  /** Keep the event. */
  invalidFrame(event: InvalidFrame): void {
    this.wire.push(["invalid frame", event]);
  }

  /** The snapshot, with counts derived from the kept events. */
  snapshot(): ServerSnapshot {
    const counts: RetryCounts = { retries: this.retries.length, gaveUps: this.gaveUps.length };
    if (this.#lastAt !== undefined) counts.lastAt = this.#lastAt;
    return { ...this.process, contentServerRetries: counts, recentErrors: [...this.#recentErrors] };
  }
}
