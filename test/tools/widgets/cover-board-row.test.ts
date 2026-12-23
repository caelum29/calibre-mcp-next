// Widget view seam (#527): the served Cover board's script runs in node:vm against a fake host and a
// stub DOM, and the test reads the search row and the message "Search inside" sends. The board gets
// one Book, so it draws the single-Book hero and the stubs need no layout.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { COVER_BOARD_HTML } from "../../../src/tools/widgets/views.js";

interface Sent {
  id?: number;
  method?: string;
  params?: { content?: { text: string }[] };
}

/** The calibre_find_books arguments these cases pass, as the host's tool-input sends them. */
interface FindArguments {
  query?: string;
  library_id?: string;
  sort?: string;
  limit?: number;
  cursor?: string;
}

/** An element as far as the board's script touches one. */
function stubElement() {
  const classes = new Set<string>();
  const listeners = new Map<string, () => void>();
  return {
    dataset: {} as Record<string, string>,
    style: { setProperty: () => undefined },
    textContent: "",
    title: "",
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
      contains: (name: string) => classes.has(name),
      toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
    },
    addEventListener: (type: string, listener: () => void) => void listeners.set(type, listener),
    click: () => listeners.get("click")?.(),
    setAttribute: () => undefined,
    appendChild: () => undefined,
    replaceChildren: () => undefined,
  };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** The board after a calibre_find_books call with `args`, whose handle carries `label`. */
async function board(args: FindArguments, label: string | null) {
  const elements = new Map<string, ReturnType<typeof stubElement>>();
  const byId = (id: string) => {
    const element = elements.get(id) ?? stubElement();
    elements.set(id, element);
    return element;
  };
  const sent: Sent[] = [];
  const listeners = new Map<string, (event: object) => void>();
  const parent = { postMessage: (message: Sent) => void sent.push(message) };
  const window = {
    parent,
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
  };
  const document = {
    getElementById: byId,
    createElement: stubElement,
    createElementNS: stubElement,
    createDocumentFragment: stubElement,
    documentElement: { dataset: {}, scrollWidth: 0, getBoundingClientRect: () => ({ height: 0 }) },
    body: stubElement(),
  };
  class ResizeObserver {
    observe() {}
  }
  const script = /<script>([\s\S]*)<\/script>/.exec(COVER_BOARD_HTML)?.[1] ?? "";
  runInNewContext(script, { window, document, ResizeObserver, setTimeout, clearTimeout });

  const host = async (message: object) => {
    listeners.get("message")?.({ source: parent, data: { jsonrpc: "2.0", ...message } });
    await settle();
  };
  const answer = (method: string, result: object) => host({ id: sent.find((m) => m.method === method)?.id, result });

  await answer("ui/initialize", { hostCapabilities: { message: {} } });
  await host({ method: "ui/notifications/tool-input", params: { arguments: args } });
  await host({ method: "ui/notifications/tool-result", params: { structuredContent: { widget_handle: "h1" } } });
  await answer("tools/call", {
    content: [],
    structuredContent: {
      library_id: "Humanities",
      label,
      books: [{ book_id: 7, title: "Dune", authors: ["Frank Herbert"], link: "", has_cover: false }],
    },
  });

  return {
    row: byId("qText").textContent,
    rowShown: byId("qLabel").classList.contains("has-q"),
    searchInside: () => {
      byId("hSearch").click();
      return sent.find((m) => m.method === "ui/message")?.params?.content?.[0]?.text;
    },
  };
}

describe("the Cover board's row for a search without a query", () => {
  it.each([
    { args: { library_id: "Humanities", limit: 25, sort: "newest" }, order: "newest first" },
    { args: { library_id: "Humanities" }, order: "by title" },
    { args: { sort: "title" }, order: "by title" },
    { args: { sort: "-pubdate" }, order: "-pubdate" },
    { args: { sort: "series,-rating" }, order: "series,-rating" },
  ])("names every Book, the order and the Library for $args", async ({ args, order }) => {
    const { row, rowShown } = await board(args, null);
    expect(row).toBe(`all Books · ${order} · Library Humanities`);
    expect(rowShown).toBe(true);
  });

  it("leaves the order out for a cursor call, whose tool input does not carry it", async () => {
    const { row } = await board({ cursor: "c1" }, null);
    expect(row).toBe("all Books · Library Humanities");
  });

  it("keeps the order of a cursor call that repeats its sort", async () => {
    const { row } = await board({ cursor: "c1", sort: "newest" }, null);
    expect(row).toBe("all Books · newest first · Library Humanities");
  });

  it("sends no description with Search inside", async () => {
    const { searchInside } = await board({ sort: "newest" }, null);
    expect(searchInside()).toBe('Search inside "Dune" (book id 7) for: ');
  });
});

describe("the Cover board's row for a search with a query", () => {
  it.each([
    { args: { query: 'tags:"python"', sort: "newest" }, label: 'tags:"python"' },
    { args: { cursor: "c1" }, label: 'tags:"python"' },
    { args: { query: 'tags:"python"' }, label: null },
  ])("shows the query alone for $args with label $label", async ({ args, label }) => {
    const { row, searchInside } = await board(args, label);
    expect(row).toBe('tags:"python"');
    expect(searchInside()).toBe('Search inside "Dune" (book id 7) for: tags:"python"');
  });
});
