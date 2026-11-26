// What the ServerLog port promises (ADR-0020), stated once and run against the JSON-lines adapter
// and the in-memory fake: withCall scopes a call, and the `tool call` record ends up attributed to
// that call's tool and its own call id, also when calls overlap.
import { describe, expect, it } from "vitest";
import type { ServerLog } from "../../src/app/ports.js";

/** One `tool call` record as the target saw it, with the call it was attributed to. */
export interface EndedCall {
  tool: string | undefined;
  call: string | undefined;
  isError: boolean;
}

export interface ServerLogTarget {
  log: ServerLog;
  /** The `tool call` records so far, in order. */
  ended: () => EndedCall[];
  /** The target's fixed clock. */
  now: Date;
}

const retry = { attempt: 1, httpStatus: 503, retryable: true, path: "/ajax/search/L", libraryId: "L" };

const ok = { durationMs: 1, isError: false };

export function describeServerLogContract(name: string, makeTarget: () => ServerLogTarget): void {
  describe(`ServerLog contract: ${name}`, () => {
    it("returns what the call returned and attributes its record to the tool and a call id", async () => {
      const { log, ended } = makeTarget();
      const value = await log.withCall("calibre_get_book", async () => {
        log.toolCallEnded(ok);
        return 7;
      });
      expect(value).toBe(7);
      const typed = ended().map((e) => ({ ...e, call: typeof e.call }));
      expect(typed).toEqual([{ tool: "calibre_get_book", call: "string", isError: false }]);
    });

    it("gives overlapping calls their own call ids", async () => {
      const { log, ended } = makeTarget();
      const gate = { open: (): void => undefined };
      const opened = new Promise<void>((resolve) => {
        gate.open = resolve;
      });
      const first = log.withCall("a", async () => {
        await opened;
        log.toolCallEnded({ ...ok, isError: true });
      });
      const second = log.withCall("b", async () => {
        log.toolCallEnded(ok);
        gate.open();
      });
      await Promise.all([first, second]);
      const [b, a] = ended();
      expect([a?.tool, a?.isError, b?.tool, b?.isError]).toEqual(["a", true, "b", false]);
      expect(a?.call).not.toBe(b?.call);
    });

    it("counts Content Server retries and give-ups, with the time of the last one (#70)", () => {
      const { log, now } = makeTarget();
      const before = log.retryCounts();
      log.contentServerRetry(retry);
      log.contentServerRetry({ ...retry, attempt: 2 });
      log.contentServerGaveUp({ ...retry, attempt: 3 });
      expect([before, log.retryCounts()]).toEqual([
        { retries: 0, gaveUps: 0 },
        { retries: 2, gaveUps: 1, lastAt: now.toISOString() },
      ]);
    });

    it("rethrows what the call threw", async () => {
      const { log } = makeTarget();
      const boom = new Error("boom");
      await expect(log.withCall("a", () => Promise.reject(boom))).rejects.toBe(boom);
    });
  });
}
