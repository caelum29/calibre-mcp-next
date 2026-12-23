// Widget view seam (#787): in chat the Reader is a short window on the page until "Show more". The served
// script runs in node:vm on the stand-in host, over a stub DOM and a stub pdf.js. A stub lays nothing out,
// so the test says how high the window is; the stub page is 792 high. What the window shows is what the view
// scrolls to: a mark brought into sight, or the sheet scrolled to its top.
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readerHost, type ViewMessage } from "../../../scripts/lib/reader-host.mjs";
import { READER_HTML } from "../../../src/tools/widgets/views.js";
import { StubElement, stubPage } from "./stub-dom.js";

/** Longer than the view's pause after a resize. */
const PAUSE = 1000;

/** A window that cuts the stub page, and one that holds it whole. */
const CUTS = 400;
const HOLDS = 800;

/** Each page's one line: "keeper" stands on pages 2 and 3. */
const LINES = ["a cover", "The keeper counted the ships", "Another keeper came", "nothing", "the end"];

const nothing = () => undefined;

const OUTLINE = [{ title: "Chapter One", level: 1, page: 2 }];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

interface Opened {
  page?: number;
  quote?: string | null;
  /** The height of the window the view lays the page out in. */
  window?: number;
  /** What the host says of itself; it lists both display modes unless told otherwise. */
  context?: object;
  sections?: typeof OUTLINE;
  /** pdf.js never gets the document. */
  held?: boolean;
}

/** calibre_reader's answer, as far as these tests need it. */
function dataResult(page: number, quote: string | null, sections: typeof OUTLINE) {
  const place = { library_id: "L", book_id: 42, page, offset: null, section: null, section_index: null, quote };
  const book = { ...place, title: "Fluent Python", authors: [], sections, page_starts: [] };
  const text = `[untrusted abcdef12]\n${JSON.stringify(book)}\n[/untrusted abcdef12]`;
  return { content: [{ type: "resource", resource: { mimeType: "application/json", text } }] };
}

const chunkResult = () => ({
  content: [
    { type: "text", text: "1000 bytes from byte 0 of 1000: Book 42's PDF in Library L." },
    { type: "resource", resource: { mimeType: "application/pdf", blob: Buffer.alloc(1000).toString("base64") } },
  ],
  structuredContent: { total_size: 1000 },
});

/** pdf.js as far as the Reader uses it: a span per line, and the text layers drawn. */
function pdfStub(held: boolean) {
  const layers: StubElement[][] = [];
  const lineOf = (n: number) => LINES[n - 1] ?? "";
  class PDFDataRangeTransport {}
  class TextLayer {
    textDivs: StubElement[] = [];
    constructor(private readonly options: { textContentSource: { page: number }; container: StubElement }) {}
    render() {
      const span = new StubElement("span");
      span.textContent = lineOf(this.options.textContentSource.page);
      this.textDivs.push(span);
      this.options.container.append(span);
      layers.push(this.textDivs);
      return Promise.resolve();
    }
  }
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    streamTextContent: () => ({ page: n }),
    getTextContent: () => Promise.resolve({ items: [{ str: lineOf(n) }] }),
    render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
  });
  const document = { numPages: LINES.length, getPage: (n: number) => Promise.resolve(page(n)) };
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: () => ({ promise: held ? new Promise<never>(() => {}) : Promise.resolve(document) }),
  };
  return { pdfjsLib, layers };
}

const MODES = { availableDisplayModes: ["inline", "fullscreen"], displayMode: "inline" };

/** The Reader on a five-page PDF, with an answer for every call of its own. */
async function reader(opened: Opened = {}) {
  const { page = 2, quote = null, context = MODES, sections = OUTLINE, held = false } = opened;
  const stub = stubPage();
  let calls = 0;
  const settle = async () => {
    for (let quiet = 0; quiet < 10; quiet = calls === 0 ? quiet + 1 : 0) {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    }
  };
  const standIn = readerHost({
    result: { structuredContent: { widget_handle: "h1", page }, content: [] },
    hostContext: context,
    callTool: (name) => Promise.resolve(name === "calibre_reader" ? dataResult(page, quote, sections) : chunkResult()),
    post: (message) => stub.post({ source: parent, data: message }),
  });
  const parent = {
    postMessage: (message: ViewMessage) => {
      calls += 1;
      setImmediate(() => void standIn.receive(message).finally(() => (calls -= 1)));
    },
  };
  let resized: () => void = nothing;
  class ResizeObserver {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe() {}
  }
  const sheet = stub.byId("sheet");
  sheet.clientHeight = opened.window ?? CUTS;
  stub.byId("findBar").hidden = true;
  const { pdfjsLib, layers } = pdfStub(held);
  const root = Object.assign(stub.document.documentElement, { getBoundingClientRect: () => ({ height: 0 }) });
  const globals = {
    window: Object.assign(stub.window, { parent }),
    document: { ...stub.document, documentElement: root },
    pdfjsLib,
    ResizeObserver,
    Blob,
    URL: { createObjectURL: () => "blob:worker" },
    atob,
    setTimeout,
    clearTimeout,
  };
  const script = [...READER_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  runInNewContext(script, globals);
  await settle();

  const act = async (id: string, event = "click") => {
    stub.byId(id).fire(event);
    await settle();
  };
  /** The marks of `className` in the text layer last drawn. */
  const marks = (className: string) =>
    (layers.at(-1) ?? [])
      .flatMap((span) => span.children)
      .filter((child): child is StubElement => "tag" in child)
      .filter((child) => child.className === className);
  return {
    sheet,
    view: () => stub.byId("reader").dataset["view"],
    offersMore: () => !stub.byId("more").hidden,
    outlineButton: () => !stub.byId("outlineToggle").hidden,
    sidebar: () => !stub.byId("outline").hidden,
    showMore: () => act("more"),
    toggle: () => act("outlineToggle"),
    next: () => act("next"),
    previous: () => act("prev"),
    zoomIn: () => act("zoomIn"),
    zoomOut: () => act("zoomOut"),
    pane: () => act("pane"),
    nextMatch: () => act("findNext"),
    find: async (query: string) => {
      await act("findToggle");
      stub.byId("findInput").value = query;
      await act("findInput", "input");
    },
    /** The host lays the view out at another width, and the view draws the page again after its pause. */
    widthBecomes: async (width: number) => {
      sheet.clientWidth = width;
      resized();
      await settle();
      vi.advanceTimersByTime(PAUSE);
      await settle();
    },
    /** How often each mark of the quote was brought into sight. */
    quoteSights: () => marks("quote").map((mark) => mark.scrolledTo),
    /** How often the current match was brought into sight. */
    matchSights: () => marks("hit current").map((mark) => mark.scrolledTo),
    /** The host gives the view's frame another size, and the pause after it passes. */
    frameResizes: async () => {
      stub.resize();
      vi.advanceTimersByTime(PAUSE);
      await settle();
    },
    /** The window the view lays the page out in gets `height`, as when the search row opens. */
    windowBecomes: async (height: number) => {
      sheet.clientHeight = height;
      resized();
      await settle();
    },
  };
}

describe("the Reader is short in chat", () => {
  it("is short while the PDF loads, with no Show more and no Outline button", async () => {
    const view = await reader({ held: true });
    expect(view.view()).toBe("short");
    expect(view.offersMore()).toBe(false);
    expect(view.outlineButton()).toBe(false);
  });

  it("is short on a host that names no display mode", async () => {
    const view = await reader({ context: {} });
    expect(view.view()).toBe("short");
    expect(view.offersMore()).toBe(true);
  });

  it("is whole in the side panel, with no Show more", async () => {
    const view = await reader({ context: { ...MODES, displayMode: "fullscreen" } });
    expect(view.view()).toBe("whole");
    expect(view.offersMore()).toBe(false);
    expect(view.outlineButton()).toBe(true);
  });
});

describe("the Reader's Show more", () => {
  it("is offered while the window cuts the page", async () => {
    const view = await reader({ window: CUTS });
    expect(view.offersMore()).toBe(true);
  });

  it("is not offered for a page the window holds", async () => {
    const view = await reader({ window: HOLDS });
    expect(view.view()).toBe("short");
    expect(view.offersMore()).toBe(false);
  });

  it("follows the window as it changes", async () => {
    const view = await reader({ window: HOLDS });
    await view.windowBecomes(CUTS);
    expect(view.offersMore()).toBe(true);
    await view.windowBecomes(HOLDS);
    expect(view.offersMore()).toBe(false);
  });

  it("follows the page as a zoom makes it smaller", async () => {
    const view = await reader({ window: 700 });
    expect(view.offersMore()).toBe(true);
    await view.zoomOut();
    expect(view.offersMore()).toBe(false);
  });

  it("makes the Reader whole, and takes itself away", async () => {
    const view = await reader();
    await view.showMore();
    expect(view.view()).toBe("whole");
    expect(view.offersMore()).toBe(false);
  });

  it("leaves the Reader whole while paging and zooming", async () => {
    const view = await reader();
    await view.showMore();
    await view.next();
    await view.zoomIn();
    expect(view.view()).toBe("whole");
    expect(view.offersMore()).toBe(false);
  });

  it("leaves the Reader whole after a trip to the side panel", async () => {
    const view = await reader();
    await view.showMore();
    await view.pane();
    await view.pane();
    expect(view.view()).toBe("whole");
    expect(view.offersMore()).toBe(false);
  });

  it("is back after a trip to the side panel from the short view", async () => {
    const view = await reader();
    await view.pane();
    expect(view.view()).toBe("whole");
    expect(view.offersMore()).toBe(false);
    await view.pane();
    expect(view.view()).toBe("short");
    expect(view.offersMore()).toBe(true);
  });
});

describe("the Reader's Outline button", () => {
  it("is absent in the short view and works once expanded", async () => {
    const view = await reader();
    expect(view.outlineButton()).toBe(false);
    await view.showMore();
    expect(view.outlineButton()).toBe(true);
    await view.toggle();
    expect(view.sidebar()).toBe(true);
  });

  it("hides a sidebar left open in the side panel, and has it again once expanded", async () => {
    const view = await reader();
    await view.pane();
    await view.toggle();
    await view.pane();
    expect(view.sidebar()).toBe(false);
    expect(view.outlineButton()).toBe(false);
    await view.showMore();
    expect(view.sidebar()).toBe(true);
    expect(view.outlineButton()).toBe(true);
  });

  it("is never there for a Book without an Outline", async () => {
    const view = await reader({ sections: [] });
    await view.showMore();
    expect(view.outlineButton()).toBe(false);
    await view.pane();
    expect(view.outlineButton()).toBe(false);
  });
});

describe("what the Reader's window shows", () => {
  it("brings the quote it was opened with into sight", async () => {
    const view = await reader({ quote: "counted the ships" });
    expect(view.quoteSights()).toEqual([1]);
  });

  it("starts a page turned to at its top, and the quote's page too", async () => {
    const view = await reader({ quote: "counted the ships" });
    view.sheet.scrollTop = 300; // where bringing the quote into sight left it
    await view.next();
    expect(view.sheet.scrollTop).toBe(0);
    view.sheet.scrollTop = 300;
    await view.previous();
    expect(view.sheet.scrollTop).toBe(0);
    expect(view.quoteSights()).toEqual([0]);
  });

  it("brings the quote into sight again when the page is redrawn or the side panel is left", async () => {
    const view = await reader({ quote: "counted the ships" });
    await view.zoomIn();
    expect(view.quoteSights()).toEqual([1]);
    await view.pane();
    await view.pane();
    expect(view.quoteSights()).toEqual([2]);
  });

  it("brings the current match into sight, on the page shown and on the one it steps to", async () => {
    const view = await reader();
    await view.find("keeper");
    expect(view.matchSights()).toEqual([1]);
    await view.nextMatch();
    expect(view.matchSights()).toEqual([1]);
  });

  it("brings the current match into sight in the expanded Reader and in the side panel", async () => {
    const view = await reader();
    await view.showMore();
    await view.find("keeper");
    expect(view.matchSights()).toEqual([1]);
    await view.pane();
    await view.nextMatch();
    expect(view.matchSights()).toEqual([1]);
  });

  it("brings the mark into sight once Show more has made the frame taller", async () => {
    const view = await reader({ quote: "counted the ships" });
    await view.showMore();
    expect(view.quoteSights()).toEqual([1]);
    await view.frameResizes();
    expect(view.quoteSights()).toEqual([2]);
    await view.frameResizes();
    expect(view.quoteSights()).toEqual([2]);
  });

  it("does not move the chat for a redraw of the expanded Reader", async () => {
    const view = await reader({ quote: "counted the ships" });
    await view.showMore();
    await view.frameResizes();
    await view.zoomIn();
    expect(view.quoteSights()).toEqual([0]);
  });

  it("goes back to the quote when the search is closed or finds nothing", async () => {
    const view = await reader({ quote: "counted the ships" });
    await view.find("keeper");
    await view.find("");
    expect(view.quoteSights()).toEqual([1]);
    await view.find("keeper");
    await view.find("walrus");
    expect(view.quoteSights()).toEqual([1]);
  });

  it("goes back to the top when a search of a Reader without a quote is closed", async () => {
    const view = await reader();
    await view.find("keeper");
    view.sheet.scrollTop = 300;
    await view.find("");
    expect(view.sheet.scrollTop).toBe(0);
  });

  it("does not move the chat for a redraw at another width", async () => {
    const view = await reader({ quote: "counted the ships" });
    // the quote stands 400 below the window's top edge: the middle of a 400 window is 200 above that
    vi.spyOn(StubElement.prototype, "getBoundingClientRect").mockImplementation(function (this: StubElement) {
      return { top: this.className === "quote" ? 500 : 100 };
    });
    await view.widthBecomes(500);
    expect(view.quoteSights()).toEqual([0]);
    expect(view.sheet.scrollTop).toBe(200);
  });
});
