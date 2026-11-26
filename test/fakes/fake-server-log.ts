// In-memory ServerLog (ADR-0020): keeps every `tool call` record with the tool and call it was
// attributed to, under the same contract as the JSON-lines adapter (test/contracts/server-log.contract.ts).
import { AsyncLocalStorage } from "node:async_hooks";
import type { ServerLog } from "../../src/app/ports.js";
import type { ToolCallRecord } from "../../src/domain/tool-call.js";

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

  /** Run `fn` as one call, with its own scope. */
  withCall<T>(tool: string, fn: () => Promise<T>): Promise<T> {
    this.#calls += 1;
    return this.#scope.run({ tool, call: `call-${this.#calls}` }, fn);
  }

  /** Keep the record with the tool and call in scope. */
  toolCallEnded(record: ToolCallRecord): void {
    const scope = this.#scope.getStore();
    this.ended.push({ tool: scope?.tool, call: scope?.call, record });
  }
}
