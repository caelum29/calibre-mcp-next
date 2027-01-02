// In-memory ServerLog (ADR-0020): keeps every `tool call` record with the tool and call it was
// attributed to, under the same contract as the JSON-lines adapter (test/contracts/server-log.contract.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerLog } from "../../src/app/ports/log.js";
import type { ContentServerRetry } from "../../src/domain/content-server/content-server-retry.js";
import type { UnknownDatatype } from "../../src/domain/content-server/unknown-datatype.js";
import { createProcessRecord, type ProcessRecord } from "../../src/domain/diagnosis/process-record.js";
import type { ServerSnapshot } from "../../src/domain/diagnosis/recent-errors.js";
import type { ArgumentsRejected, ResultRejected, UnknownTool } from "../../src/domain/diagnosis/sdk-rejections.js";
import type { IndexBookFailed, IndexRunEnded, IndexRunStarted } from "../../src/domain/index-run/index-run-record.js";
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
  readonly #record: ProcessRecord;

  /** `now` dates events; `process` is what the snapshot reports about the process. */
  constructor(
    now: () => Date = () => new Date(),
    private readonly process: Pick<ServerSnapshot, "pid" | "uptimeMs" | "logFile"> = {
      pid: 1,
      uptimeMs: 0,
      logFile: null,
    },
  ) {
    this.#record = createProcessRecord(now);
  }

  /** Run `fn` as one call, with its own scope. */
  withCall<T>(tool: string, fn: () => Promise<T>): Promise<T> {
    this.#calls += 1;
    return this.#scope.run({ tool, call: `call-${this.#calls}` }, fn);
  }

  /** Keep the record with the tool and call in scope. */
  toolCallEnded(record: ToolCallRecord): void {
    const scope = this.#scope.getStore();
    this.ended.push({ tool: scope?.tool, call: scope?.call, record });
    this.#record.toolCallEnded(scope?.tool, record);
  }

  /** Keep the retry event. */
  contentServerRetry(event: ContentServerRetry): void {
    this.retries.push(event);
    this.#record.contentServerRetry();
  }

  /** Keep the give-up event. */
  contentServerGaveUp(event: ContentServerRetry): void {
    this.gaveUps.push(event);
    this.#record.contentServerGaveUp();
  }

  /** Every `unknown datatype` event (#430), in order. */
  readonly unknownDatatypes: UnknownDatatype[] = [];

  /** Keep the event. */
  unknownDatatype(event: UnknownDatatype): void {
    this.unknownDatatypes.push(event);
  }

  /** Every SDK rejection (#72), named as in the log, in order. */
  readonly rejections: [string, unknown][] = [];

  /** Keep the event. */
  argumentsRejected(event: ArgumentsRejected): void {
    this.rejections.push(["arguments rejected", event]);
  }

  /** Keep the event; a refused result is an `internal` fault, as in the real log. */
  resultRejected(event: ResultRejected): void {
    this.rejections.push(["result rejected", event]);
    this.#record.resultRejected(event);
  }

  /** Keep the event. */
  unknownTool(event: UnknownTool): void {
    this.rejections.push(["unknown tool", event]);
  }

  /** Every event of a run over an Index, named as in the log, in order. */
  readonly indexRuns: [string, unknown][] = [];

  indexRunStarted(event: IndexRunStarted): void {
    this.indexRuns.push(["index run started", event]);
  }

  indexRunEnded(event: IndexRunEnded): void {
    this.indexRuns.push(["index run ended", event]);
  }

  indexBookFailed(event: IndexBookFailed): void {
    this.indexRuns.push(["index book failed", event]);
  }

  /** The `process` constructor argument, plus Recent errors and retry counts from the ProcessRecord. */
  snapshot(): ServerSnapshot {
    return { ...this.process, ...this.#record.snapshot() };
  }
}
