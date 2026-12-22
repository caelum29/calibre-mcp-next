// Widget view seam (#778, ADR-0054): the Reader takes its place from calibre_reader, through the Handle,
// and nothing else from calibre_show_book's result. The served script runs in node:vm on a fake host that
// hands the view's calls to the real tools, over a stub DOM and a stub pdf.js whose pages hold the same
// text as the PDF's Book text.
import { runInNewContext } from "node:vm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { widgetHandleLine } from "../../../src/domain/widget/widget-handle.js";
import { READER_HTML } from "../../../src/tools/widgets/views.js";
import { aBook, aLibrary } from "../../fakes/builders.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { FakeContentServer } from "../../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../../helpers.js";
import { StubElement, stubPage } from "./stub-dom.js";

const PAUSE = 1000;
const CHANGED = "The book's file changed: ask Claude to open it again";
const COULD_NOT_LOAD = "Couldn't load part of the book. Check that Calibre is running, then try again.";

/** Each PDF page's printed lines: page 3 holds two sections, page 4 two sections of one title. */
const PAGES = [
  ["Cover"],
  ["A short foreword.", "Chapter One", "It begins."],
  ["Section Alpha", "The keeper counted the ships.", "Section Beta", "The keeper slept."],
  ["Chapter Two", "Exercises", "Count the ships.", "Exercises", "Count the gulls."],
];

const PDF_TEXT = PAGES.map((lines) => `${lines.join("\n")}\n\f`).join("");

const OUTLINE = [
  { title: "Chapter One", page: 2, level: 1 },
  { title: "Section Alpha", page: 3, level: 2 },
  { title: "Section Beta", page: 3, level: 2 },
  { title: "Chapter Two", page: 4, level: 1 },
  { title: "Exercises", page: 4, level: 2 },
  { title: "Exercises", page: 4, level: 2 },
];

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

let app: Connected;

beforeAll(async () => {
  const pdf = { text: PDF_TEXT, outlineSources: { pdfOutline: OUTLINE } };
  app = await connectStdio({ pin: "2026-07-28" }, [], {
    server: new FakeContentServer({
      info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
      books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", formats: ["PDF"] })] },
      files: { "My_Books/42/PDF": new Uint8Array(3000).fill(7) },
    }),
    providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf } }) }],
  });
});
afterAll(() => app.close());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

interface Sent {
  id?: number;
  method?: string;
  params?: { name?: string; arguments?: JsonObject; content?: { type: string; text?: string }[] };
}

interface Host {
  /** What the host hands the view of calibre_show_book's result: all of it, its text, or its Handle's line. */
  hands?: "all" | "text" | "line";
  /** What calibre_reader answers in place of the tool, call by call; the calls after these reach the tool. */
  fails?: ("down" | "refused")[];
  /** How many of the first calls for bytes fail, as with a stopped Content Server. */
  bytesDown?: number;
  /** The tool whose answers wait for `release()`. */
  held?: "calibre_reader" | "calibre_reader_bytes";
}

const refusal = (text: string) => ({ content: [{ type: "text", text }], isError: true });
const REFUSALS = {
  down: refusal("[unreachable] The Content Server did not answer."),
  refused: refusal("[invalid_handle] The Book's file changed since it was opened."),
};

const linesOf = (n: number) => PAGES[n - 1] ?? [];

/** pdf.js as far as the Reader uses it: a span per printed line, and the text layers it was asked for. */
function pdfStub() {
  const drawn: number[] = [];
  const layers: StubElement[][] = [];
  class PDFDataRangeTransport {}
  class TextLayer {
    textDivs: StubElement[] = [];
    constructor(private readonly options: { textContentSource: { page: number }; container: StubElement }) {}
    render() {
      for (const line of linesOf(this.options.textContentSource.page)) {
        const span = new StubElement("span");
        span.textContent = line;
        this.textDivs.push(span);
        this.options.container.append(span);
      }
      layers.push(this.textDivs);
      return Promise.resolve();
    }
  }
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    streamTextContent: () => ({ page: n }),
    getTextContent: () => Promise.resolve({ items: linesOf(n).map((str) => ({ str, hasEOL: true })) }),
    render: () => {
      drawn.push(n);
      return { promise: Promise.resolve(), cancel: () => undefined };
    },
  });
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: () => ({
      promise: Promise.resolve({ numPages: PAGES.length, getPage: (n: number) => Promise.resolve(page(n)) }),
    }),
  };
  return { pdfjsLib, drawn, layers };
}

const elementsIn = (node: StubElement): StubElement[] =>
  node.childNodes.filter((child): child is StubElement => child.nodeType === 1);

const isMarked = (entry: StubElement) => entry.attributes.get("aria-current") === "location";

/** What the human reads in a span, a marked run in [brackets]. */
const rendered = (span: StubElement): string =>
  span.childNodes.map((node) => (node.nodeName === "MARK" ? `[${node.textContent}]` : node.textContent)).join("");

/** The Reader on what calibre_show_book answers `args`. */
async function reader(args: JsonObject, { hands = "all", fails = [], bytesDown = 0, held }: Host = {}) {
  const page = stubPage();
  const { pdfjsLib, drawn, layers } = pdfStub();
  const sent: Sent[] = [];
  const waiting: (() => void)[] = [];
  const toFail = [...fails];
  let down = bytesDown;
  let holding = held !== undefined;
  let calls = 0;
  const settle = async () => {
    for (let quiet = 0; quiet < 10; quiet = calls === 0 ? quiet + 1 : 0) {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    }
  };
  const host = (message: object) => page.post({ source: parent, data: { jsonrpc: "2.0", ...message } });
  const resultOf = async (name: string, toolArgs: JsonObject) => {
    if (name === "calibre_reader") {
      const failure = toFail.shift();
      if (failure) return REFUSALS[failure];
    }
    if (name === "calibre_reader_bytes" && down > 0) {
      down -= 1;
      return REFUSALS.down;
    }
    return app.client.callTool({ name, arguments: toolArgs });
  };
  const answer = async ({ id, method, params }: Sent) => {
    if (method === "ui/initialize") return host({ id, result: { hostCapabilities: {}, hostContext: {} } });
    if (method === "ui/update-model-context") return host({ id, result: {} });
    if (method !== "tools/call" || !params?.name) return undefined;
    return host({ id, result: await resultOf(params.name, params.arguments ?? {}) });
  };
  const run = (message: Sent) => {
    calls += 1;
    setImmediate(() => void answer(message).finally(() => (calls -= 1)));
  };
  const parent = {
    postMessage: (message: Sent) => {
      sent.push(message);
      if (holding && message.params?.name === held) waiting.push(() => run(message));
      else run(message);
    },
  };
  class ResizeObserver {
    observe() {}
  }
  let nonces = 0;
  const globals = {
    window: Object.assign(page.window, { parent }),
    document: page.document,
    pdfjsLib,
    ResizeObserver,
    Blob,
    URL: { createObjectURL: () => "blob:worker" },
    atob,
    setTimeout,
    clearTimeout,
    crypto: {
      getRandomValues: (bytes: Uint8Array) => {
        nonces += 1;
        bytes.fill(0);
        bytes[bytes.length - 1] = nonces;
        return bytes;
      },
    },
  };
  const script = [...READER_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  runInNewContext(script, globals);
  await settle();

  const shown = await app.client.callTool({ name: "calibre_show_book", arguments: args });
  const { widget_handle: handle } = z.object({ widget_handle: z.string() }).parse(shown.structuredContent);
  const handed = {
    all: shown,
    text: { content: shown.content },
    line: { content: [{ type: "text", text: widgetHandleLine(handle) }] },
  };
  host({ method: "ui/notifications/tool-result", params: handed[hands] });
  await settle();

  const act = async (element: StubElement) => {
    element.fire("click");
    await settle();
  };
  const entries = () => elementsIn(page.byId("sections")).flatMap((item) => elementsIn(item));
  const told = () =>
    sent.flatMap((m) =>
      m.method === "ui/update-model-context" ? [(m.params?.content ?? []).map((c) => c.text ?? "").join("\n")] : [],
    );
  const state = async () => {
    vi.advanceTimersByTime(PAUSE);
    await settle();
    return told().at(-1) ?? "";
  };
  return {
    drawn,
    told,
    state,
    box: () => page.byId("pageNo").value,
    title: () => page.byId("title").textContent,
    view: () => page.byId("reader").dataset["state"],
    message: () => page.byId("failedText").textContent,
    retryShown: () => !page.byId("retry").hidden,
    retry: () => act(page.byId("retry")),
    release: async () => {
      holding = false;
      for (const go of waiting.splice(0)) go();
      await settle();
    },
    calls: (name: string) => sent.filter((m) => m.params?.name === name).length,
    spans: () => (layers.at(-1) ?? []).map((span) => rendered(span)),
    marked: () =>
      entries()
        .filter(isMarked)
        .map((entry) => entry.textContent),
    /** Where in the sidebar the marked entries stand, from 0. */
    markedAt: () => entries().flatMap((entry, i) => (isMarked(entry) ? [i] : [])),
    click: (title: string) => {
      const entry = entries().find((e) => e.textContent === title);
      if (!entry) throw new Error(`no entry ${title}`);
      return act(entry);
    },
    next: () => act(page.byId("next")),
    previous: () => act(page.byId("prev")),
  };
}

/** The section a Reader state names, out of its fence; its own words when it names none. */
const sectionOf = (state: string): string | undefined =>
  /^Section:\n\[untrusted [0-9a-f]+\]\n(.*)$/m.exec(state)?.[1] ?? /^Section: .*$/m.exec(state)?.[0];

const at = (words: string): number => PDF_TEXT.indexOf(words);

describe.each(["all", "text", "line"] as const)(
  "the Reader takes its place from calibre_reader, the host handing %s of the result",
  (hands) => {
    it("opens at the PDF page, with the Book's header", async () => {
      const view = await reader({ book_id: 42, page: 3 }, { hands });
      expect([view.box(), view.drawn, view.title()]).toEqual(["3", [3], "Fluent Python"]);
    });

    it("marks the first match of the highlight on that page", async () => {
      const view = await reader({ book_id: 42, page: 3, highlight: "The keeper" }, { hands });
      expect(view.spans()).toEqual([
        "Section Alpha",
        "[The keeper] counted the ships.",
        "Section Beta",
        "The keeper slept.",
      ]);
    });

    it("names the section holding the offset, and the last one after paging away and back", async () => {
      const view = await reader({ book_id: 42, offset: at("The keeper counted") }, { hands });
      expect([view.marked(), sectionOf(await view.state())]).toEqual([["Section Alpha"], "Section Alpha"]);
      await view.next();
      await view.previous();
      expect([view.marked(), sectionOf(await view.state())]).toEqual([["Section Beta"], "Section Beta"]);
    });

    it("tells the Library, the Book and the page's offset", async () => {
      const view = await reader({ book_id: 42, page: 3 }, { hands });
      const state = await view.state();
      expect(state).toContain("Reader state, Library My_Books:");
      expect(state).toContain("\n- Book 42: Fluent Python\n");
      expect(state).toContain(`PDF page 3 of 4. calibre_read_book with format=PDF and offset=${at("Section Alpha")} `);
    });
  },
);

describe("the Reader opened at an offset", () => {
  it("names no section before the first heading of its page, until the page is turned", async () => {
    const view = await reader({ book_id: 42, offset: at("A short foreword.") });
    expect([view.marked(), sectionOf(await view.state())]).toEqual([[], "Section: not known."]);
    await view.next();
    await view.previous();
    expect(view.marked()).toEqual(["Chapter One"]);
  });

  it("names the section the human clicks", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper counted") });
    await view.click("Section Beta");
    expect([view.marked(), sectionOf(await view.state())]).toEqual([["Section Beta"], "Section Beta"]);
  });

  it("marks the entry that holds the offset when two sections share a title", async () => {
    const view = await reader({ book_id: 42, offset: at("Count the ships.") });
    expect(view.markedAt()).toEqual([4]);
  });
});

describe("the Reader marks the match nearest to the offset (#779)", () => {
  const PAGE_3 = ["Section Alpha", "The keeper counted the ships.", "Section Beta", "The keeper slept."];

  it("marks the second of two matches when opened at it", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper slept"), highlight: "The keeper" });
    expect(view.spans()).toEqual([...PAGE_3.slice(0, 3), "[The keeper] slept."]);
  });

  it("marks the first of two matches when opened at it", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper counted"), highlight: "The keeper" });
    expect(view.spans()).toEqual([PAGE_3[0], "[The keeper] counted the ships.", ...PAGE_3.slice(2)]);
  });

  it("marks the Book text at the offset without a highlight", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper slept") });
    expect(view.spans()).toEqual([...PAGE_3.slice(0, 3), "[The keeper slept.]"]);
  });

  it("marks the line at the offset when the page has it twice", async () => {
    const view = await reader({ book_id: 42, offset: PDF_TEXT.lastIndexOf("Exercises") });
    expect(view.spans()).toEqual(["Chapter Two", "Exercises", "Count the ships.", "[Exercises]", "Count the gulls."]);
  });
});

describe("the Reader opened on what another tool returns (#779)", () => {
  const passageShape = z.object({ passages: z.array(z.object({ offset: z.number(), excerpt: z.string() })) });

  it("marks the second match for a Passage's offset and words of its excerpt", async () => {
    const found = await app.client.callTool({
      name: "calibre_search_in_book",
      arguments: { book_id: 42, query: "slept" },
    });
    const [passage] = passageShape.parse(found.structuredContent).passages;
    // the words are cut from the excerpt, as the model would pass them on
    const words = /The keeper(?= slept)/.exec(passage?.excerpt ?? "")?.[0] ?? "";
    const view = await reader({ book_id: 42, offset: passage?.offset ?? -1, highlight: words });
    expect(view.spans()).toContain("[The keeper] slept.");
  });

  it("marks the heading at an Outline section's offset", async () => {
    const outline = await app.client.callTool({ name: "calibre_get_book_outline", arguments: { book_id: 42 } });
    const sections = z.object({ sections: z.array(z.object({ char_start: z.number() })) });
    const beta = sections.parse(outline.structuredContent).sections[2];
    const view = await reader({ book_id: 42, offset: beta?.char_start ?? -1 });
    expect(view.spans()).toContain("[Section Beta]");
  });
});

describe("the Reader opens once it has both the place and the PDF", () => {
  it.each(["calibre_reader", "calibre_reader_bytes"] as const)(
    "asks for both at once, and draws nothing and tells nothing while %s has not answered",
    async (held) => {
      const view = await reader({ book_id: 42, page: 3 }, { held });
      expect([view.calls("calibre_reader"), view.calls("calibre_reader_bytes")]).toEqual([1, 1]);
      await view.state();
      expect([view.drawn, view.told()]).toEqual([[], []]);
      await view.release();
      expect([view.drawn, view.view()]).toEqual([[3], "loaded"]);
    },
  );
});

describe("without calibre_reader's answer there is no Reader", () => {
  it("shows the error with Try again, and opens on it", async () => {
    const view = await reader({ book_id: 42, page: 3 }, { fails: ["down"] });
    await view.state();
    expect([view.view(), view.message(), view.retryShown()]).toEqual(["error", COULD_NOT_LOAD, true]);
    expect([view.drawn, view.told()]).toEqual([[], []]);
    await view.retry();
    expect([view.drawn, view.view(), view.title()]).toEqual([[3], "loaded", "Fluent Python"]);
    expect([view.calls("calibre_reader"), view.calls("calibre_reader_bytes")]).toEqual([2, 1]);
  });

  it("asks again for the first chunk too when that failed as well", async () => {
    const view = await reader({ book_id: 42, page: 3 }, { fails: ["down"], bytesDown: 1 });
    await view.retry();
    expect([view.drawn, view.view()]).toEqual([[3], "loaded"]);
    expect([view.calls("calibre_reader"), view.calls("calibre_reader_bytes")]).toEqual([2, 2]);
  });

  it("says the file changed for a refused Handle, with no button", async () => {
    const view = await reader({ book_id: 42, page: 3 }, { fails: ["refused"] });
    expect([view.view(), view.message(), view.retryShown()]).toEqual(["error", CHANGED, false]);
    expect(view.drawn).toEqual([]);
  });

  it("keeps saying so when the first chunk fails afterwards", async () => {
    const host: Host = { fails: ["refused"], bytesDown: 1, held: "calibre_reader_bytes" };
    const view = await reader({ book_id: 42, page: 3 }, host);
    await view.release();
    expect([view.message(), view.retryShown()]).toEqual([CHANGED, false]);
  });
});

describe("a section clicked before the PDF is open", () => {
  it("takes the mark from the section holding the offset at once", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper counted") }, { held: "calibre_reader_bytes" });
    await view.click("Section Beta");
    expect(view.marked()).toEqual(["Section Beta"]);
  });
});

describe.each(["text", "line"] as const)("on a host handing %s of the result", (hands) => {
  it("names the section the human clicks over the one holding the offset", async () => {
    const view = await reader({ book_id: 42, offset: at("The keeper counted") }, { hands });
    await view.click("Section Beta");
    expect([view.marked(), sectionOf(await view.state())]).toEqual([["Section Beta"], "Section Beta"]);
  });

  it("opens on Try again after calibre_reader failed once", async () => {
    const view = await reader({ book_id: 42, page: 3 }, { hands, fails: ["down"] });
    expect([view.view(), view.message()]).toEqual(["error", COULD_NOT_LOAD]);
    await view.retry();
    expect([view.drawn, view.view()]).toEqual([[3], "loaded"]);
  });

  it("says the file changed for a refused Handle", async () => {
    const view = await reader({ book_id: 42, page: 3 }, { hands, fails: ["refused"] });
    expect([view.message(), view.retryShown(), view.drawn]).toEqual([CHANGED, false, []]);
  });
});
