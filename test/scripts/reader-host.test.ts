// The stand-in host of `pnpm reader:draw` (#761): what it answers to a message of the Reader view and
// what it forwards to the server. No browser and no server: a fake callTool, and the posted messages.
import { describe, expect, it } from "vitest";
import { readerHost, type ReaderHostOptions, type ViewMessage } from "../../scripts/lib/reader-host.mjs";

const RESULT = {
  content: [{ type: "text", text: "Showing in the Reader" }],
  structuredContent: { book_id: 12, page: 40, widget_handle: "h1" },
};

/** A host on RESULT, with what it posted to the view and what it asked the server for. */
function host(options: Partial<ReaderHostOptions> = {}) {
  const posted: unknown[] = [];
  const called: [string, unknown][] = [];
  const standIn = readerHost({
    result: RESULT,
    callTool: (name, args) => {
      called.push([name, args]);
      return Promise.resolve({ content: [], structuredContent: { total_size: 7 } });
    },
    post: (message) => void posted.push(message),
    ...options,
  });
  return { standIn, posted, called };
}

type Params = NonNullable<ViewMessage["params"]>;
const request = (id: number, method: string, params: Params = {}) => ({ jsonrpc: "2.0", id, method, params });
const notification = (method: string, params: Params = {}) => ({ jsonrpc: "2.0", method, params });

describe("readerHost", () => {
  it("answers ui/initialize with its theme and the two display modes", async () => {
    const { standIn, posted } = host({ theme: "dark" });

    await standIn.receive(request(1, "ui/initialize"));

    expect(posted).toMatchObject([
      {
        jsonrpc: "2.0",
        id: 1,
        result: {
          protocolVersion: "2026-01-26",
          hostContext: { theme: "dark", displayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] },
        },
      },
    ]);
  });

  it("answers ui/initialize with a host context it was given, in place of its own", async () => {
    const { standIn, posted } = host({ hostContext: { theme: "dark" } });

    await standIn.receive(request(1, "ui/initialize"));

    expect(posted).toHaveLength(1);
    expect(posted[0]).toHaveProperty("result.hostContext", { theme: "dark" });
  });

  it("answers ui/update-model-context with an empty result and refuses nothing", async () => {
    const { standIn, posted } = host();

    await standIn.receive(request(10, "ui/update-model-context", { content: [] }));

    expect(posted).toEqual([{ jsonrpc: "2.0", id: 10, result: {} }]);
    expect(standIn.refused).toEqual([]);
  });

  it("sends the tool result once the view says it is initialized", async () => {
    const { standIn, posted } = host();

    await standIn.receive(notification("ui/notifications/initialized"));

    expect(posted).toEqual([{ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: RESULT }]);
  });

  it("with strip, drops structuredContent from the tool-result notification", async () => {
    const { standIn, posted } = host({ strip: true });

    await standIn.receive(notification("ui/notifications/initialized"));

    expect(posted).toStrictEqual([
      { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { content: RESULT.content } },
    ]);
  });

  it("with strip, keeps structuredContent on the answer to a tools/call", async () => {
    const { standIn, posted } = host({ strip: true });

    await standIn.receive(request(2, "tools/call", { name: "calibre_reader_bytes", arguments: { start: 0 } }));

    expect(posted).toEqual([{ jsonrpc: "2.0", id: 2, result: { content: [], structuredContent: { total_size: 7 } } }]);
  });

  it("forwards a tools/call of any name with its arguments", async () => {
    const { standIn, called } = host();

    await standIn.receive(request(3, "tools/call", { name: "calibre_next_app_tool", arguments: { handle: "h1" } }));

    expect(called).toEqual([["calibre_next_app_tool", { handle: "h1" }]]);
  });

  it("answers a tools/call the server fails with a JSON-RPC error", async () => {
    const { standIn, posted } = host({ callTool: () => Promise.reject(new Error("the server is gone")) });

    await standIn.receive(request(4, "tools/call", { name: "calibre_reader", arguments: {} }));

    expect(posted).toEqual([{ jsonrpc: "2.0", id: 4, error: { code: -32_603, message: "the server is gone" } }]);
  });

  it("counts the tool calls it has not answered yet", async () => {
    const waiting: ((result: object) => void)[] = [];
    const { standIn } = host({
      callTool: () =>
        new Promise((resolve) => {
          waiting.push(resolve);
        }),
    });

    const call = standIn.receive(request(5, "tools/call", { name: "calibre_reader", arguments: {} }));
    expect(standIn.pending).toBe(1);
    waiting.forEach((resolve) => void resolve({ content: [] }));
    await call;

    expect(standIn.pending).toBe(0);
  });

  it("grants the display mode the view asks for", async () => {
    const { standIn, posted } = host();

    await standIn.receive(request(6, "ui/request-display-mode", { mode: "fullscreen" }));

    expect(posted).toEqual([{ jsonrpc: "2.0", id: 6, result: { mode: "fullscreen" } }]);
    expect(standIn.displayMode).toBe("fullscreen");
  });

  it("answers any other request with a JSON-RPC error and lists its method", async () => {
    const { standIn, posted } = host();

    await standIn.receive(request(7, "ui/open-link"));

    expect(posted).toEqual([
      { jsonrpc: "2.0", id: 7, error: { code: -32_601, message: "Method not found: ui/open-link" } },
    ]);
    expect(standIn.refused).toEqual(["ui/open-link"]);
  });

  it("keeps the height the view reports and answers no notification", async () => {
    const { standIn, posted } = host();

    await standIn.receive(notification("ui/notifications/size-changed", { height: 912, width: 700 }));

    expect(standIn.height).toBe(912);
    expect(posted).toEqual([]);
    expect(standIn.refused).toEqual([]);
  });

  it("is light by default", async () => {
    const { standIn, posted } = host();

    await standIn.receive(request(8, "ui/initialize"));

    expect(posted).toMatchObject([{ result: { hostContext: { theme: "light" } } }]);
  });

  it("keeps the reported height over another notification", async () => {
    const { standIn } = host();
    await standIn.receive(notification("ui/notifications/size-changed", { height: 912 }));

    await standIn.receive(notification("ui/notifications/initialized"));

    expect(standIn.height).toBe(912);
  });

  it("answers nothing to the view's own answers", async () => {
    const { standIn, posted } = host();

    await standIn.receive({ jsonrpc: "2.0", id: 9 });

    expect(posted).toEqual([]);
    expect(standIn.refused).toEqual([]);
  });
});
