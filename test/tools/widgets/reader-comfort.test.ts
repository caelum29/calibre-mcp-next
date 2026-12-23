// Widget view seam (#717): the Reader's search, zoom, pane button and failure messages. The served script
// runs in node:vm on the stand-in host, over a stub DOM built from the served markup and a stub pdf.js whose
// pages have known text. The test reads what the human sees: the count, the marks, the scale a page is
// drawn at, the button and the message, and what the view sends the host.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { readerHost, type ViewMessage } from "../../../scripts/lib/reader-host.mjs";
import type { JsonObject } from "../../../src/domain/kernel/json.js";
import { READER_HTML } from "../../../src/tools/widgets/views.js";

const CHUNK = 512 * 1024;
/** A 1,300 KiB PDF file: two whole chunks and a rest. */
const FILE = Uint8Array.from({ length: 1300 * 1024 }, (_, i) => i % 251);
/** The Handle of a file that changes once its first chunk is served. */
const CHANGING = "changing";
/** The Handle of a file that changed before the first chunk. */
const STALE = "stale";

const CHANGED = "The book's file changed: ask Claude to open it again";
const COULD_NOT_LOAD = "Couldn't load part of the book. Check that Calibre is running, then try again.";

interface TextItem {
  str: string;
  hasEOL?: boolean;
}

/** Five pages: "python" is on four of them, five times; two words of it are split by an item end. */
const TEXT: Record<number, TextItem[]> = {
  1: [{ str: "Intro to Python" }],
  2: [{ str: "Nothing to see" }],
  3: [{ str: "The python and " }, { str: "more Python", hasEOL: true }],
  4: [{ str: "A pyth" }, { str: "on split" }],
  5: [{ str: "the python", hasEOL: true }, { str: "reader" }],
};

interface Sent extends ViewMessage {
  params?: { name?: string; mode?: string; arguments?: { handle: string; start: number; length: number } };
}

/** An element as far as the Reader's script touches one. */
function stubElement(tag = "div") {
  const listeners = new Map<string, (event: object) => void>();
  const attributes = new Map<string, string>();
  const element = {
    tag,
    attributes,
    dataset: {} as Record<string, string>,
    style: { setProperty: () => undefined },
    textContent: "",
    value: "",
    hidden: false,
    disabled: false,
    clientWidth: 612,
    width: 0,
    height: 0,
    className: "",
    children: [] as object[],
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    appendChild: (child: object) => void element.children.push(child),
    replaceChildren: (...children: object[]) => void (element.children = children),
    focus: () => undefined,
    blur: () => undefined,
    select: () => undefined,
    getContext: () => ({}),
    fire: (type: string, extra: object = {}) =>
      listeners.get(type)?.({ target: element, preventDefault: () => undefined, ...extra }),
  };
  return element;
}

type Element = ReturnType<typeof stubElement>;

const isElement = (child: object): child is Element => "tag" in child;

const textOf = (node: object): string => ("data" in node && typeof node.data === "string" ? node.data : "");

const refusal = (text: string) => ({ content: [{ type: "text", text }], isError: true });

/** What the human reads in a text layer's span: its text, a match in [brackets], the current one starred. */
const rendered = (div: Element): string =>
  div.children.length === 0
    ? div.textContent
    : div.children
        .map((child) =>
          isElement(child) ? `[${child.textContent}]${child.className.includes("current") ? "*" : ""}` : textOf(child),
        )
        .join("");

/** calibre_reader's answer, as far as these tests need it: the PDF page it names. */
function placeResult(page: number) {
  const book = { library_id: "L", book_id: 42, title: "Fluent Python", authors: [], sections: [], page_starts: [] };
  const json = JSON.stringify({ ...book, page, offset: null, section: null, section_index: null, quote: null });
  const text = `[untrusted abcdef12]\n${json}\n[/untrusted abcdef12]`;
  return { content: [{ type: "resource", resource: { mimeType: "application/json", text } }] };
}

/** Whether the served markup gives the element `id` the hidden attribute. */
const hiddenInMarkup = (id: string): boolean =>
  new RegExp(`<[a-z]+[^>]*\\sid="${id}"[^>]*\\shidden[\\s>]`).test(READER_HTML);

async function settle() {
  for (let round = 0; round < 8; round += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

interface Transport {
  requestDataRange: (begin: number, end: number) => void;
}

interface Layer {
  page: number;
  textDivs: Element[];
}

/** pdf.js as far as the Reader uses it: pages with known text, and what it was asked to draw and read. */
function pdfStub(pageCount: number, held: number[], unread: number[]) {
  const seen = {
    drawn: [] as number[],
    scales: [] as number[],
    textRead: [] as number[],
    layers: [] as Layer[],
    handed: [] as { begin: number; bytes: number }[],
    transport: undefined as Transport | undefined,
  };
  const waiting: (() => void)[] = [];
  const gate = new Promise<void>((resolve) => {
    waiting.push(resolve);
  });
  const heldPages = new Set(held);
  class PDFDataRangeTransport {
    constructor(
      readonly length: number,
      readonly initialData: Uint8Array,
    ) {}
    onDataRange(begin: number, chunk: Uint8Array) {
      seen.handed.push({ begin, bytes: chunk.length });
    }
  }
  class TextLayer {
    textDivs: Element[] = [];
    textContentItemsStr: string[] = [];
    constructor(private readonly options: { textContentSource: { page: number } }) {}
    render() {
      const { page } = this.options.textContentSource;
      for (const item of TEXT[page] ?? []) {
        const div = stubElement("span");
        div.textContent = item.str;
        this.textDivs.push(div);
        this.textContentItemsStr.push(item.str);
      }
      seen.layers.push({ page, textDivs: this.textDivs });
      return Promise.resolve();
    }
    cancel() {}
  }
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    streamTextContent: () => ({ page: n }),
    getTextContent: async () => {
      seen.textRead.push(n);
      if (heldPages.has(n)) await gate;
      if (unread.includes(n)) throw new Error(`page ${n} cannot be read`);
      return { items: TEXT[n] ?? [] };
    },
    render: ({ viewport }: { viewport: { scale: number } }) => {
      seen.drawn.push(n);
      seen.scales.push(viewport.scale);
      return { promise: Promise.resolve(), cancel: () => undefined };
    },
  });
  const getPage = (n: number) => Promise.resolve(page(n));
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: (options: { range: Transport }) => {
      seen.transport = options.range;
      return { promise: Promise.resolve({ numPages: pageCount, getPage }) };
    },
  };
  return { pdfjsLib, seen, release: () => waiting.forEach((resolve) => void resolve()) };
}

interface Opened {
  /** What the host lists as `availableDisplayModes`; unset lists none. */
  modes?: string[];
  /** The Content Server is stopped: every chunk comes back as an unreachable error. */
  down?: boolean;
  /** Pages whose text pdf.js has not loaded yet, until `view.arrive()`. */
  held?: number[];
  /** Pages whose text cannot be read. */
  unread?: number[];
}

/** The Reader opened on page `page` of a five-page PDF, with an answer for every call of its own. */
async function reader(handle = "h1", page = 1, { modes, down = false, held = [], unread = [] }: Opened = {}) {
  const elements = new Map<string, Element>();
  const byId = (id: string) => {
    let element = elements.get(id);
    if (!element) {
      element = stubElement();
      element.hidden = hiddenInMarkup(id);
      elements.set(id, element);
    }
    return element;
  };
  const sent: Sent[] = [];
  const listeners = new Map<string, (event: object) => void>();
  let serverDown = down;
  const host = (message: object) =>
    listeners.get("message")?.({ source: parent, data: { jsonrpc: "2.0", ...message } });
  const bytes = ({ handle: h, start, length }: { handle: string; start: number; length: number }) => {
    if (h === STALE || (h === CHANGING && start !== 0)) {
      return refusal("[invalid_handle] The Book's file changed since it was opened.");
    }
    if (serverDown) return refusal("[unreachable] The Content Server did not answer.");
    const chunk = FILE.slice(start, start + length);
    return {
      content: [
        {
          type: "text",
          text: `${chunk.length} bytes from byte ${start} of ${FILE.length}: Book 42's PDF in Library L.`,
        },
        { type: "resource", resource: { mimeType: "application/pdf", blob: Buffer.from(chunk).toString("base64") } },
      ],
      structuredContent: { start, length: chunk.length, total_size: FILE.length },
    };
  };
  const context = modes ? { availableDisplayModes: modes, displayMode: "inline" } : {};
  const standIn = readerHost({
    result: { structuredContent: { widget_handle: handle, page }, content: [] },
    hostContext: { theme: "dark", ...context },
    callTool: async (name: string, args: JsonObject) => {
      if (name === "calibre_reader") return placeResult(page);
      if (name !== "calibre_reader_bytes") throw new Error(`no answer for ${name}`);
      return bytes({ handle: String(args["handle"]), start: Number(args["start"]), length: Number(args["length"]) });
    },
    post: host,
  });
  const parent = {
    postMessage: (message: Sent) => {
      sent.push(message);
      setImmediate(() => void standIn.receive(message));
    },
  };
  const window = {
    parent,
    devicePixelRatio: 1,
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
  };
  const root = { ...stubElement(), scrollHeight: 0, scrollWidth: 0 };
  const document = {
    getElementById: byId,
    createElement: stubElement,
    createTextNode: (data: string) => ({ data }),
    documentElement: root,
    body: stubElement(),
  };
  class ResizeObserver {
    observe() {}
  }
  const { pdfjsLib, seen, release } = pdfStub(5, held, unread);
  const URL = { createObjectURL: () => "blob:worker" };
  const globals = { window, document, pdfjsLib, ResizeObserver, Blob, URL, atob, setTimeout, clearTimeout };
  const script = [...READER_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  runInNewContext(script, globals);
  await settle();
  await settle();

  const act = async (id: string, event = "click", extra: object = {}) => {
    byId(id).fire(event, extra);
    await settle();
  };
  const find = async (query: string) => {
    await act("findToggle");
    byId("findInput").value = query;
    await act("findInput", "input");
  };
  return {
    seen,
    byId,
    act,
    find,
    arrive: async () => {
      release();
      await settle();
    },
    serverUp: () => void (serverDown = false),
    stop: () => void (serverDown = true),
    /** pdf.js asks the transport for a range, as it does for a page it does not have. */
    ask: async (begin: number, end: number) => {
      seen.transport?.requestDataRange(begin, end);
      await settle();
    },
    hostSays: async (message: object) => {
      host(message);
      await settle();
    },
    // the calls of the bytes tool: the header has its own tests
    calls: () =>
      sent.flatMap((m) =>
        m.params?.name === "calibre_reader_bytes" && m.params.arguments ? [m.params.arguments] : [],
      ),
    displayRequests: () => sent.flatMap((m) => (m.method === "ui/request-display-mode" ? [m.params?.mode] : [])),
    initialize: sent.find((m) => m.method === "ui/initialize")?.params,
    box: () => `${byId("pageNo").value} / ${byId("pageCount").textContent}`,
    count: () => byId("findCount").textContent,
    note: () => byId("findNote").textContent,
    state: () => byId("reader").dataset["state"],
    message: () => byId("failedText").textContent,
    zoomLabel: () => byId("zoomLevel").textContent,
    /** The text layer of the page last drawn, as the human reads it. */
    spans: () => (seen.layers.at(-1)?.textDivs ?? []).map((div) => rendered(div)),
  };
}

/** The width the view gave the page it drew, as a CSS length. */
const pageWidth = (sheet: Element): string => {
  const box = sheet.children[0];
  return box && "style" in box && typeof box.style === "object" && box.style && "width" in box.style
    ? String(box.style.width)
    : "";
};

const bytesCall = (start: number, length: number) => ({ handle: "h1", start, length });

describe("the Reader searches the Book", () => {
  it("counts the matches in the Book and goes to the first from the page shown on", async () => {
    const view = await reader("h1", 4);
    await view.find("python");
    expect(view.count()).toBe("4 / 5");
    expect(view.box()).toBe("4 / 5");
    expect(view.seen.drawn).toEqual([4]);
  });

  it("reads the pages from the one shown to the last, then round from the first", async () => {
    const view = await reader("h1", 4);
    await view.find("python");
    expect(view.seen.textRead).toEqual([4, 5, 1, 2, 3]);
  });

  it("ignores case", async () => {
    const view = await reader();
    await view.find("PYTHON");
    expect(view.count()).toBe("1 / 5");
  });

  it.each([
    ["python split", 4, "a word split between two items of a line"],
    ["python reader", 5, "a phrase that runs over a line end"],
  ])("finds %j on page %i: %s", async (query, page) => {
    const view = await reader();
    await view.find(query);
    expect(view.count()).toBe("1 / 1");
    expect(view.box()).toBe(`${page} / 5`);
  });

  it("walks the matches in the order of the Book, each on its page, and round from the last", async () => {
    const view = await reader();
    await view.find("python");
    const walked: string[] = [];
    for (let step = 0; step < 5; step += 1) {
      await view.act("findNext");
      walked.push(`${view.count()} on ${view.box()}`);
    }
    expect(walked).toEqual(["2 / 5 on 3 / 5", "3 / 5 on 3 / 5", "4 / 5 on 4 / 5", "5 / 5 on 5 / 5", "1 / 5 on 1 / 5"]);
    expect(view.seen.drawn).toEqual([1, 3, 4, 5, 1]);
  });

  it("walks back from the first match to the last", async () => {
    const view = await reader();
    await view.find("python");
    await view.act("findPrev");
    expect(view.count()).toBe("5 / 5");
    expect(view.box()).toBe("5 / 5");
  });

  it("walks on with Enter, and back with Shift+Enter", async () => {
    const view = await reader();
    await view.find("python");
    await view.act("findInput", "keydown", { key: "Enter" });
    expect(view.count()).toBe("2 / 5");
    await view.act("findInput", "keydown", { key: "Enter", shiftKey: true });
    expect(view.count()).toBe("1 / 5");
  });

  it("says when nothing matches, and nothing when the query is empty", async () => {
    const view = await reader();
    await view.find("javascript");
    expect(view.count()).toBe("No matches");
    await view.find("");
    expect(view.count()).toBe("");
  });

  it("says it is still searching while pages are not loaded, and has the whole count once they arrive", async () => {
    const view = await reader("h1", 1, { held: [4, 5] });
    await view.find("python");
    expect(view.count()).toBe("1 / 3");
    expect(view.note()).toBe("Searching… 3 of 5 pages");
    await view.arrive();
    expect(view.count()).toBe("1 / 5");
    expect(view.note()).toBe("");
  });

  it("still says the search stopped after a step through what it had found", async () => {
    const view = await reader("h1", 1, { unread: [4] });
    await view.find("python");
    await view.act("findNext");
    expect(view.note()).toBe("The search stopped: couldn't read the pages.");
  });

  it("marks the matches on the page, the current one apart, and moves the mark with the walk", async () => {
    const view = await reader("h1", 3);
    await view.find("python");
    expect(view.spans()).toEqual(["The [python]* and ", "more [Python]"]);
    await view.act("findNext");
    expect(view.spans()).toEqual(["The [python] and ", "more [Python]*"]);
  });

  it("marks them again when the page is drawn at another zoom", async () => {
    const view = await reader("h1", 3);
    await view.find("python");
    await view.act("zoomIn");
    expect(view.spans()).toEqual(["The [python]* and ", "more [Python]"]);
  });

  it("takes the marks off, and the query, when the search is closed", async () => {
    const view = await reader("h1", 3);
    await view.find("python");
    await view.act("findToggle");
    expect(view.spans()).toEqual(["The python and ", "more Python"]);
    expect(view.byId("findBar").hidden).toBe(true);
    expect(view.byId("findInput").value).toBe("");
  });
});

describe("the Reader zooms", () => {
  it("draws at 125% of the width after a zoom in, and keeps it when it pages on", async () => {
    const view = await reader("h1", 3);
    await view.act("zoomIn");
    await view.act("next");
    expect(view.seen.scales).toEqual([1, 1.25, 1.25]);
    expect(view.zoomLabel()).toBe("125%");
  });

  it("zooms in step by step, then out, then back to the width of the view", async () => {
    const view = await reader("h1", 3);
    await view.act("zoomIn");
    await view.act("zoomIn");
    await view.act("zoomOut");
    await view.act("zoomLevel");
    expect(view.seen.scales).toEqual([1, 1.25, 1.5, 1.25, 1]);
    expect(view.zoomLabel()).toBe("Fit");
  });

  it("zooms out below the width of the view", async () => {
    const view = await reader("h1", 3);
    await view.act("zoomOut");
    expect(view.seen.scales).toEqual([1, 0.75]);
    expect(view.zoomLabel()).toBe("75%");
  });

  it("cannot press the zoom level at Fit, only at another zoom", async () => {
    const view = await reader("h1", 3);
    expect(view.byId("zoomLevel").disabled).toBe(true);
    await view.act("zoomIn");
    expect(view.byId("zoomLevel").disabled).toBe(false);
  });

  it("stops at 400% and at 50%", async () => {
    const view = await reader("h1", 3);
    for (let press = 0; press < 5; press += 1) await view.act("zoomIn");
    expect(view.seen.scales.at(-1)).toBe(4);
    expect(view.byId("zoomIn").disabled).toBe(true);
    await view.act("zoomLevel");
    for (let press = 0; press < 2; press += 1) await view.act("zoomOut");
    expect(view.seen.scales.at(-1)).toBe(0.5);
    expect(view.byId("zoomOut").disabled).toBe(true);
    expect(view.byId("zoomIn").disabled).toBe(false);
  });
});

describe("a zoomed page", () => {
  it("is drawn as wide as its zoom, so the sheet scrolls sideways to what is past the view", async () => {
    const view = await reader("h1", 3);
    await view.act("zoomIn");
    expect(pageWidth(view.byId("sheet"))).toBe("765px");
  });
});

describe("the Reader's pane", () => {
  it("asks the host for no display mode before the human clicks", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    expect(view.displayRequests()).toEqual([]);
  });

  it("declares the inline and fullscreen display modes", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    expect(view.initialize).toMatchObject({ appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] } });
  });

  it("shows the pane button when the host lists fullscreen", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    expect(hiddenInMarkup("pane")).toBe(true);
    expect(view.byId("pane").hidden).toBe(false);
  });

  it.each([[undefined], [["inline"]]])("shows no pane button when the host lists %j", async (modes) => {
    const view = await reader("h1", 3, modes ? { modes } : {});
    expect(view.byId("pane").hidden).toBe(true);
  });

  it("shows the button once a later host context lists fullscreen", async () => {
    const view = await reader("h1", 3);
    await view.hostSays({
      method: "ui/notifications/host-context-changed",
      params: { availableDisplayModes: ["inline", "fullscreen"] },
    });
    expect(hiddenInMarkup("pane")).toBe(true);
    expect(view.byId("pane").hidden).toBe(false);
  });

  it("asks the host for fullscreen on the click, and for inline on the next", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    await view.act("pane");
    await view.act("pane");
    expect(view.displayRequests()).toEqual(["fullscreen", "inline"]);
  });

  it("asks for fullscreen again after the host took the view back to inline", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    await view.act("pane");
    await view.hostSays({ method: "ui/notifications/host-context-changed", params: { displayMode: "inline" } });
    await view.act("pane");
    expect(view.displayRequests()).toEqual(["fullscreen", "fullscreen"]);
  });
});

/** The attribute `name` of each button the served markup has, in order. */
const buttonAttributes = (name: string): (string | undefined)[] =>
  [...(READER_HTML.split("<script")[0] ?? "").matchAll(/<button\b[^>]*>/g)].map(
    ([tag]) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1],
  );

describe("the Reader's hints", () => {
  it("has one on every button of its markup", () => {
    expect(buttonAttributes("title")).toEqual([
      "Outline",
      "Previous page",
      "Next page",
      "Search the book",
      "Zoom out",
      "Fit to width",
      "Zoom in",
      "Open in a pane",
      "Previous match",
      "Next match",
      "Try again",
      "Show more",
    ]);
  });

  it("uses the words of each button's accessible name", () => {
    const hints = buttonAttributes("title");
    const names = buttonAttributes("aria-label").map((name, i) => name ?? hints[i]); // Try again is named by its text
    expect(hints).toEqual(names);
  });

  it("changes the pane button's with its accessible name", async () => {
    const view = await reader("h1", 3, { modes: ["inline", "fullscreen"] });
    await view.act("pane");
    expect(view.byId("pane").attributes.get("title")).toBe("Back to the chat");
    await view.act("pane");
    expect(view.byId("pane").attributes.get("title")).toBe("Open in a pane");
  });
});

describe("the Reader's messages", () => {
  it("says the file changed when a later chunk is refused, with no retry", async () => {
    const view = await reader("changing", 3);
    await view.ask(CHUNK, 2 * CHUNK);
    expect(view.state()).toBe("error");
    expect(view.message()).toBe(CHANGED);
    expect(view.byId("retry").hidden).toBe(true);
    expect(view.calls()).toEqual([
      { ...bytesCall(0, CHUNK), handle: "changing" },
      { ...bytesCall(CHUNK, CHUNK), handle: "changing" },
    ]);
  });

  it("says the same when the first chunk is refused", async () => {
    const view = await reader("stale", 3);
    expect(view.message()).toBe(CHANGED);
    expect(view.byId("retry").hidden).toBe(true);
  });

  it("offers a retry when a later chunk fails, and fetches the same range again", async () => {
    const view = await reader("h1", 3, { down: false });
    view.stop();
    await view.ask(CHUNK, 2 * CHUNK);
    expect(view.state()).toBe("error");
    expect(view.message()).toBe(COULD_NOT_LOAD);
    expect(view.byId("retry").hidden).toBe(false);
    view.serverUp();
    await view.act("retry");
    expect(view.calls().slice(1)).toEqual([bytesCall(CHUNK, CHUNK), bytesCall(CHUNK, CHUNK)]);
    expect(view.state()).toBe("loaded");
    expect(view.byId("retry").hidden).toBe(true);
  });

  it("keeps the retry for a missing chunk when something else fails meanwhile", async () => {
    const view = await reader("h1", 3);
    view.stop();
    await view.ask(CHUNK, 2 * CHUNK);
    await view.hostSays({ method: "ui/notifications/tool-cancelled" });
    expect(view.message()).toBe(COULD_NOT_LOAD);
    expect(view.byId("retry").hidden).toBe(false);
  });

  it("offers a retry when the first chunk fails, and opens the Book on it", async () => {
    const view = await reader("h1", 3, { down: true });
    expect(view.state()).toBe("error");
    expect(view.message()).toBe(COULD_NOT_LOAD);
    expect(view.seen.drawn).toEqual([]);
    view.serverUp();
    await view.act("retry");
    expect(view.seen.drawn).toEqual([3]);
    expect(view.box()).toBe("3 / 5");
    expect(view.state()).toBe("loaded");
  });
});
