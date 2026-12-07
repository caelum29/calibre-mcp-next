// The Process record (#386, ADR-0020): Server log events in, the Recent errors and Content Server
// retry counts calibre_status shows out, kept once for the JSON-lines adapter and the fake alike.
import { describe, expect, it } from "vitest";
import { createProcessRecord } from "../../../src/domain/diagnosis/process-record.js";

const at = (minute: number): string => `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;

/** A record over a clock the test moves by setting `clock.minute`. */
function setup() {
  const clock = { minute: 0 };
  const record = createProcessRecord(() => new Date(at(clock.minute)));
  return { clock, record };
}

const fault = (errorCode: string, libraryId?: string) =>
  libraryId === undefined ? { isError: true, errorCode } : { isError: true, errorCode, libraryId };

describe("ProcessRecord", () => {
  it("starts with no Recent errors and no retries", () => {
    const { record } = setup();
    expect(record.snapshot()).toEqual({ contentServerRetries: { retries: 0, gaveUps: 0 }, recentErrors: [] });
  });

  it("keeps Server faults of ended tool calls, most recently seen first, a repeat counted in its group", () => {
    const { clock, record } = setup();
    clock.minute = 1;
    record.toolCallEnded("calibre_find_books", fault("unreachable", "L"));
    clock.minute = 2;
    record.toolCallEnded("calibre_get_book", fault("timeout"));
    clock.minute = 3;
    record.toolCallEnded("calibre_find_books", fault("unreachable", "L"));
    expect(record.snapshot().recentErrors).toEqual([
      { tool: "calibre_find_books", errorCode: "unreachable", libraryId: "L", count: 2, firstAt: at(1), lastAt: at(3) },
      { tool: "calibre_get_book", errorCode: "timeout", libraryId: null, count: 1, firstAt: at(2), lastAt: at(2) },
    ]);
  });

  it("leaves out successes, failures the model fixes itself, and a call ended outside any tool", () => {
    const { record } = setup();
    record.toolCallEnded("calibre_get_book", { isError: false });
    record.toolCallEnded("calibre_find_books", fault("invalid_query"));
    record.toolCallEnded(undefined, fault("unreachable", "L"));
    expect(record.snapshot().recentErrors).toEqual([]);
  });

  it("keeps 20 groups: a 21st evicts the least recently seen", () => {
    const { clock, record } = setup();
    for (let i = 0; i < 21; i += 1) {
      clock.minute = i;
      record.toolCallEnded(`tool_${i}`, fault("unreachable"));
    }
    const tools = record.snapshot().recentErrors.map((g) => g.tool);
    expect([tools.length, tools[0], tools.at(-1), tools.includes("tool_0")]).toEqual([20, "tool_20", "tool_1", false]);
  });

  it("keeps a result the SDK refused as an internal fault of its tool, with no Library", () => {
    const { clock, record } = setup();
    clock.minute = 7;
    record.resultRejected({ tool: "calibre_get_book", rpcId: 3, path: "book", error: "bad", args: { library: "L" } });
    expect(record.snapshot().recentErrors).toEqual([
      { tool: "calibre_get_book", errorCode: "internal", libraryId: null, count: 1, firstAt: at(7), lastAt: at(7) },
    ]);
  });

  it("counts Content Server retries and give-ups, with the time of the last of either", () => {
    const { clock, record } = setup();
    clock.minute = 1;
    record.contentServerRetry();
    clock.minute = 2;
    record.contentServerRetry();
    clock.minute = 3;
    record.contentServerGaveUp();
    clock.minute = 4;
    record.contentServerRetry();
    expect(record.snapshot().contentServerRetries).toEqual({ retries: 3, gaveUps: 1, lastAt: at(4) });
  });

  it("hands out a copy: changing a snapshot leaves the record as it was", () => {
    const { record } = setup();
    record.contentServerRetry();
    record.toolCallEnded("calibre_find_books", fault("unreachable"));
    const taken = record.snapshot();
    taken.contentServerRetries.retries = 99;
    taken.recentErrors.length = 0;
    const again = record.snapshot();
    expect([again.contentServerRetries.retries, again.recentErrors.length]).toEqual([1, 1]);
  });
});
