// The wire watcher (#72, ADR-0020 "What the SDK rejects before Nest"): pairs a tools/call request with
// its response by JSON-RPC id and reports what the SDK refused itself. Pure: lines in, events out.
import { describe, expect, it } from "vitest";
import {
  createWireWatcher,
  MAX_PENDING,
  type ArgumentsRejected,
  type InvalidFrame,
  type ResultRejected,
  type UnknownTool,
  type WireEvents,
} from "../../../src/domain/diagnosis/wire-frames.js";

class Recorder implements WireEvents {
  readonly events: [string, unknown][] = [];
  argumentsRejected(e: ArgumentsRejected): void {
    this.events.push(["arguments rejected", e]);
  }
  resultRejected(e: ResultRejected): void {
    this.events.push(["result rejected", e]);
  }
  unknownTool(e: UnknownTool): void {
    this.events.push(["unknown tool", e]);
  }
  invalidFrame(e: InvalidFrame): void {
    this.events.push(["invalid frame", e]);
  }
}

const call = (id: number, name: string, args: object = {}) =>
  JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const result = (id: number, text: string, isError = true) =>
  JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } });

function watch(enumKeys: ReadonlySet<string> = new Set()) {
  const rec = new Recorder();
  return { rec, w: createWireWatcher(rec, () => enumKeys) };
}

describe("the wire watcher", () => {
  it("reports the SDK's argument rejection with the path, the message and the summarised arguments", () => {
    const { rec, w } = watch(new Set(["mode"]));
    w.fromClient(call(7, "calibre_find_books", { query: 123, mode: "fts", note: "free text" }));
    w.fromServer(
      result(
        7,
        "Input validation error: Invalid arguments for tool calibre_find_books: query: Invalid input: expected string, received number",
      ),
    );
    expect(rec.events).toEqual([
      [
        "arguments rejected",
        {
          tool: "calibre_find_books",
          rpcId: 7,
          path: "query",
          error: "Invalid input: expected string, received number",
          args: { query: 123, mode: "fts", note: "[text, 9 chars]" },
        },
      ],
    ]);
  });

  it("reports the SDK's result rejection", () => {
    const { rec, w } = watch();
    w.fromClient(call(8, "test_bad_out", { library: "L" }));
    w.fromServer(
      result(
        8,
        "Output validation error: Invalid structured content for tool test_bad_out: n: Invalid input: expected number, received string",
      ),
    );
    expect(rec.events).toEqual([
      [
        "result rejected",
        {
          tool: "test_bad_out",
          rpcId: 8,
          path: "n",
          error: "Invalid input: expected number, received string",
          args: { library: "L" },
        },
      ],
    ]);
  });

  it("reports a call to an unknown tool", () => {
    const { rec, w } = watch();
    w.fromClient(call(9, "no_such_tool"));
    w.fromServer(
      JSON.stringify({ jsonrpc: "2.0", id: 9, error: { code: -32_602, message: "Tool no_such_tool not found" } }),
    );
    expect(rec.events).toEqual([["unknown tool", { tool: "no_such_tool", rpcId: 9 }]]);
  });

  it("says nothing about a normal result, an error result of ours, or other methods", () => {
    const { rec, w } = watch();
    w.fromClient(call(1, "calibre_status"));
    w.fromServer(result(1, "fine", false));
    w.fromClient(call(2, "calibre_get_book"));
    w.fromServer(result(2, "[book_not_found] Library L has no Book with id 9."));
    w.fromClient(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }));
    w.fromServer(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { tools: [] } }));
    w.fromClient(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
    expect(rec.events).toEqual([]);
  });

  it("reports a frame that is not JSON-RPC by its size only, from either side", () => {
    const { rec, w } = watch();
    w.fromClient("not json at all");
    w.fromServer(JSON.stringify({ hello: "world" }));
    expect(rec.events).toEqual([
      ["invalid frame", { from: "client", chars: 15 }],
      ["invalid frame", { from: "server", chars: 17 }],
    ]);
  });

  it("drops a pending call once it is answered", () => {
    const { w } = watch();
    w.fromClient(call(1, "calibre_status"));
    w.fromClient(call(2, "calibre_status"));
    w.fromServer(result(1, "fine", false));
    expect(w.pending()).toBe(1);
  });

  it(`keeps at most ${MAX_PENDING} unanswered calls, dropping the oldest`, () => {
    const { rec, w } = watch();
    for (let id = 0; id < MAX_PENDING + 5; id += 1) w.fromClient(call(id, "calibre_status"));
    expect(w.pending()).toBe(MAX_PENDING);
    w.fromServer(
      JSON.stringify({ jsonrpc: "2.0", id: 0, error: { code: -32_602, message: "Tool calibre_status not found" } }),
    );
    expect(rec.events).toEqual([]); // id 0 was dropped: its answer is no longer paired
  });

  // #95 review: the edges of pairing and of reading a response.
  it("pairs by exact id: a string id does not answer a number id of the same value", () => {
    const { rec, w } = watch();
    w.fromClient(call(5, "no_such_tool"));
    w.fromServer(
      JSON.stringify({ jsonrpc: "2.0", id: "5", error: { code: -32_602, message: "Tool no_such_tool not found" } }),
    );
    expect([rec.events, w.pending()]).toEqual([[], 1]);
  });

  it("ignores blank lines on both sides and a response without a usable id", () => {
    const { rec, w } = watch();
    w.fromClient("   ");
    w.fromServer("");
    w.fromServer(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32_700, message: "Parse error" } }));
    expect(rec.events).toEqual([]);
  });

  it("leaves other errors, non-text first blocks and nameless calls unreported", () => {
    const { rec, w } = watch();
    w.fromClient(call(1, "calibre_status"));
    w.fromServer(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32_603, message: "Internal error" } }));
    w.fromClient(call(2, "calibre_status"));
    w.fromServer(
      JSON.stringify({ jsonrpc: "2.0", id: 2, result: { content: [{ type: "image", data: "" }], isError: true } }),
    );
    w.fromClient(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { arguments: {} } }));
    expect([rec.events, w.pending()]).toEqual([[], 0]);
  });

  it("gives a refusal with no path an empty path and the whole message", () => {
    const { rec, w } = watch();
    w.fromClient(call(4, "t"));
    w.fromServer(result(4, "Input validation error: Invalid arguments for tool t: Required"));
    expect(rec.events).toEqual([["arguments rejected", { tool: "t", rpcId: 4, path: "", error: "Required" }]]);
  });
});
