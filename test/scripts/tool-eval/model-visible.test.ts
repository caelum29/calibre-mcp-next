// The tools the tool-selection eval shows the model (#537): MCP Apps hosts leave a tool out of the
// model's list when its `_meta.ui.visibility` does not name "model", so the eval does too.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CatalogTool } from "../../../scripts/lib/tool-eval/case.mjs";
import { modelVisible } from "../../../scripts/lib/tool-eval/server-tools.mjs";
import { connectStdio, fakeSettings, type Connected } from "../../helpers.js";

const bare = (name: string): CatalogTool => ({ name, inputSchema: { type: "object" } });
const tool = (name: string, meta: object): CatalogTool => ({ ...bare(name), _meta: meta });

const shown = (tools: CatalogTool[]) => modelVisible(tools).map((t) => t.name);

describe("modelVisible", () => {
  it("keeps a tool with no _meta", () => {
    expect(shown([bare("calibre_find_books")])).toEqual(["calibre_find_books"]);
  });

  it("keeps a tool whose _meta.ui has no visibility (a Widget drawn beside it)", () => {
    expect(shown([tool("calibre_get_book", { ui: { resourceUri: "ui://calibre/book-card.html" } })])).toEqual([
      "calibre_get_book",
    ]);
  });

  it("keeps a tool whose _meta has no ui", () => {
    expect(shown([tool("calibre_status", { "anthropic/alwaysLoad": true })])).toEqual(["calibre_status"]);
  });

  it("keeps a tool whose _meta.ui is null", () => {
    expect(shown([tool("calibre_status", { ui: null })])).toEqual(["calibre_status"]);
  });

  it("leaves out a tool only a Widget calls", () => {
    expect(shown([tool("calibre_open_book", { ui: { visibility: ["app"] } })])).toEqual([]);
  });

  it("keeps a tool visible to the model only", () => {
    expect(shown([tool("calibre_read_book", { ui: { visibility: ["model"] } })])).toEqual(["calibre_read_book"]);
  });

  it("keeps a tool visible to the model and the app", () => {
    expect(shown([tool("calibre_read_book", { ui: { visibility: ["model", "app"] } })])).toEqual(["calibre_read_book"]);
  });

  it("leaves out a tool visible to no one", () => {
    expect(shown([tool("calibre_read_book", { ui: { visibility: [] } })])).toEqual([]);
  });

  it("keeps the order of the tools it keeps", () => {
    const tools = [
      bare("calibre_b"),
      tool("calibre_widget", { ui: { visibility: ["app"] } }),
      tool("calibre_a", { ui: { visibility: ["model", "app"] } }),
    ];

    expect(shown(tools)).toEqual(["calibre_b", "calibre_a"]);
  });
});

describe("modelVisible on the real tools/list, Write gate on", () => {
  let connected: Connected;
  let listed: CatalogTool[];
  beforeAll(async () => {
    connected = await connectStdio({ pin: "2026-07-28" }, [], { settings: { ...fakeSettings, writeEnabled: true } });
    listed = (await connected.client.listTools()).tools;
  });
  afterAll(async () => {
    await connected.close();
  });

  it("leaves out exactly the Widget-only tools", () => {
    const hidden = listed.map((t) => t.name).filter((name) => !modelVisible(listed).some((t) => t.name === name));

    expect(hidden.sort()).toEqual([
      "calibre_book_card",
      "calibre_cover_board",
      "calibre_open_book",
      "calibre_reader",
      "calibre_reader_bytes",
    ]);
  });
});
