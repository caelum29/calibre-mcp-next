// Widget view seam (#716): the Reader's header and Outline sidebar. The served script runs in node:vm
// on the stand-in host, over a stub DOM built from the served markup and a stub
// pdf.js. The test reads what the human sees: the header, the entries, the marked one and the page. The last
// describe hands the view's calls to the real tools, so a renamed field of their answer shows (#780).
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readerHost, type ReaderHostOptions, type ViewMessage } from "../../../scripts/lib/reader-host.mjs";
import { BOOK_TEXT_SOURCE } from "../../../src/app/ports/book-text.js";
import { READER_HTML } from "../../../src/tools/widgets/views.js";
import { aBook, aLibrary } from "../../fakes/builders.js";
import { FakeBookTextSource } from "../../fakes/fake-book-text-source.js";
import { coverKey, FakeContentServer } from "../../fakes/fake-content-server.js";
import { connectStdio, type Connected } from "../../helpers.js";

interface Section {
  title: string;
  level: number;
  page: number;
}

/** A front page, then a chapter and two sections of it, two of them starting on page 3. */
const SECTIONS: Section[] = [
  { title: "Chapter One", level: 1, page: 2 },
  { title: "Section Alpha", level: 2, page: 3 },
  { title: "Section Beta", level: 2, page: 3 },
  { title: "Chapter Two", level: 1, page: 5 },
];

interface Book {
  title: string;
  authors: string[];
  sections: Section[];
  cover: boolean;
}

const BOOK: Book = { title: "Fluent Python", authors: ["Luciano Ramalho"], sections: SECTIONS, cover: true };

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
    src: "",
    title: "",
    hidden: false,
    disabled: false,
    clientWidth: 0,
    className: "",
    children: [] as object[],
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    appendChild: (child: object) => void element.children.push(child),
    replaceChildren: (...children: object[]) => void (element.children = children),
    getContext: () => ({}),
    fire: (type: string) => listeners.get(type)?.({ target: element, preventDefault: () => undefined }),
  };
  return element;
}

type Element = ReturnType<typeof stubElement>;

/** What a stub was given as a child is a stub too: the script only appends elements it created. */
const isElement = (child: unknown): child is Element => typeof child === "object" && child !== null && "tag" in child;

/** The elements of `tag` under `root`, in order. */
const descendants = (root: Element, tag: string): Element[] =>
  root.children.flatMap((child) =>
    isElement(child) ? [...(child.tag === tag ? [child] : []), ...descendants(child, tag)] : [],
  );

/** Whether the served markup gives the element `id` the hidden attribute. */
const hiddenInMarkup = (id: string): boolean =>
  new RegExp(`<[a-z]+[^>]*\\sid="${id}"[^>]*\\shidden[\\s>]`).test(READER_HTML);

async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

/** calibre_reader's answer: the JSON resource in its fence, after the text and the cover. */
function dataResult({ title, authors, sections, cover }: Book, page: number) {
  const place = { library_id: "L", book_id: 42, page, offset: null, section: null, section_index: null, quote: null };
  const json = JSON.stringify({ ...place, title, authors, page_count: 5, total_size: 1000, sections });
  return {
    content: [
      { type: "text", text: "Reader data, Library L:" },
      ...(cover ? [{ type: "image", data: "/9j/2Q==", mimeType: "image/jpeg" }] : []),
      {
        type: "resource",
        resource: { mimeType: "application/json", text: `[untrusted abcdef12]\n${json}\n[/untrusted abcdef12]` },
      },
    ],
  };
}

const chunkResult = () => ({
  content: [
    { type: "text", text: "1000 bytes from byte 0 of 1000: Book 42's PDF in Library L." },
    { type: "resource", resource: { mimeType: "application/pdf", blob: Buffer.alloc(1000).toString("base64") } },
  ],
  structuredContent: { total_size: 1000 },
});

function pdfStub() {
  const drawn: number[] = [];
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    streamTextContent: () => ({}),
    render: () => {
      drawn.push(n);
      return { promise: Promise.resolve(), cancel: () => undefined };
    },
  });
  class PDFDataRangeTransport {}
  class TextLayer {
    render = () => Promise.resolve();
  }
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: () => ({
      promise: Promise.resolve({ numPages: 5, getPage: (n: number) => Promise.resolve(page(n)) }),
    }),
  };
  return { pdfjsLib, drawn };
}

interface Sent extends ViewMessage {
  params?: { name?: string; arguments?: { handle: string } };
}

interface Opened {
  page?: number;
  /** The width the host gives the view. */
  width?: number;
  /** calibre_reader refused, as for a file that changed. */
  refused?: boolean;
  /** The server's result and tools, in place of the hand-written ones: the Book, page and refusal go unused. */
  served?: Pick<ReaderHostOptions, "result" | "callTool">;
}

const nothing = () => undefined;

/** Settles once pdf.js has the next Reader's document; {@link holdPdf} keeps it back. */
let pdfGate = Promise.resolve();

/** Holds the next Reader's PDF back until the returned function is called. */
function holdPdf(): () => Promise<void> {
  let open: () => void = nothing;
  pdfGate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return () => {
    open();
    return settle();
  };
}

/** The Reader opened at `page` on a Book, with an answer for both of its tools. */
async function reader(book: Book = BOOK, { page = 1, width = 900, refused = false, served }: Opened = {}) {
  const elements = new Map<string, Element>();
  const byId = (id: string) => {
    let element = elements.get(id);
    if (!element) {
      element = stubElement();
      element.hidden = hiddenInMarkup(id);
      element.clientWidth = width;
      elements.set(id, element);
    }
    return element;
  };
  const sent: Sent[] = [];
  const listeners = new Map<string, (event: object) => void>();
  const callTool = async (name: string) => {
    if (name === "calibre_reader_bytes") return chunkResult();
    if (name !== "calibre_reader") throw new Error(`no answer for ${name}`);
    const refusal = { content: [{ type: "text", text: "[unreachable] No answer." }], isError: true };
    return refused ? refusal : dataResult(book, page);
  };
  const standIn = readerHost({
    result: { structuredContent: { widget_handle: "h1", page }, content: [] },
    callTool,
    ...served,
    hostContext: {},
    post: (message) => listeners.get("message")?.({ source: parent, data: message }),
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
  const root = { ...stubElement(), scrollWidth: 0, getBoundingClientRect: () => ({ height: 0 }) };
  const document = { getElementById: byId, createElement: stubElement, documentElement: root, body: stubElement() };
  let resized: () => void = nothing;
  class ResizeObserver {
    constructor(callback: () => void) {
      resized = callback;
    }
    observe() {}
  }
  const { pdfjsLib, drawn } = pdfStub();
  const getDocument = pdfjsLib.getDocument;
  const gate = pdfGate;
  pdfGate = Promise.resolve();
  pdfjsLib.getDocument = () => ({ promise: gate.then(() => getDocument().promise) });
  const URL = { createObjectURL: () => "blob:worker" };
  const globals = { window, document, pdfjsLib, ResizeObserver, Blob, URL, atob, setTimeout, clearTimeout };
  const script = [...READER_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  runInNewContext(script, globals);
  await settle();
  await settle();

  const entries = () => descendants(byId("sections"), "button");
  const act = async (element: Element, event = "click") => {
    element.fire(event);
    await settle();
  };
  return {
    byId,
    drawn,
    /** The host lays the view out at `laidOut` pixels. */
    layOut: async (laidOut: number) => {
      for (const element of elements.values()) element.clientWidth = laidOut;
      resized();
      await settle();
    },
    dataCalls: () => sent.flatMap((m) => (m.params?.name === "calibre_reader" ? [m.params] : [])),
    entries: () => entries().map((e) => e.textContent),
    hints: () => entries().map((e) => e.title),
    levels: () => entries().map((e) => e.dataset["level"]),
    marked: () =>
      entries()
        .filter((e) => e.attributes.get("aria-current") === "location")
        .map((e) => e.textContent),
    box: () => byId("pageNo").value,
    state: () => byId("reader").dataset["state"],
    click: (title: string) => {
      const entry = entries().find((e) => e.textContent === title);
      if (!entry) throw new Error(`no entry ${title}`);
      return act(entry);
    },
    next: () => act(byId("next")),
    previous: () => act(byId("prev")),
    toggle: () => act(byId("outlineToggle")),
    showMore: () => act(byId("more")),
    sidebar: () => ({
      shown: !byId("outline").hidden,
      toggle: !byId("outlineToggle").hidden,
      expanded: byId("outlineToggle").attributes.get("aria-expanded"),
    }),
  };
}

describe("the Reader's header", () => {
  it("asks calibre_reader once, with the Handle", async () => {
    const view = await reader();
    expect(view.dataCalls()).toEqual([{ name: "calibre_reader", arguments: { handle: "h1" } }]);
  });

  it("shows the Book's title, authors and cover", async () => {
    const view = await reader({ ...BOOK, authors: ["Luciano Ramalho", "Guido van Rossum"] });
    expect(view.byId("head").hidden).toBe(false);
    expect(view.byId("title").textContent).toBe("Fluent Python");
    expect(view.byId("authors").textContent).toBe("Luciano Ramalho, Guido van Rossum");
    expect(descendants(view.byId("cover"), "img").map((img) => img.src)).toEqual(["data:image/jpeg;base64,/9j/2Q=="]);
  });

  it("hints at the full title and all authors on the title", async () => {
    const view = await reader({ ...BOOK, authors: ["Luciano Ramalho", "Guido van Rossum"] });
    expect(view.byId("title").title).toBe("Fluent Python\nLuciano Ramalho, Guido van Rossum");
  });

  it("hints at the title alone for a Book with no authors", async () => {
    const view = await reader({ ...BOOK, authors: [] });
    expect(view.byId("title").title).toBe("Fluent Python");
  });

  it("keeps the placeholder cover for a Book without one", async () => {
    const view = await reader({ ...BOOK, cover: false });
    expect(view.byId("head").hidden).toBe(false);
    expect(descendants(view.byId("cover"), "img")).toEqual([]);
  });

  it("stays out when calibre_reader is refused, and so does the page: the error offers Try again", async () => {
    const view = await reader(BOOK, { refused: true });
    expect(view.byId("head").hidden).toBe(true);
    expect(view.sidebar()).toMatchObject({ shown: false, toggle: false });
    expect(view.state()).toBe("error");
    expect(view.byId("retry").hidden).toBe(false);
    expect(view.drawn).toEqual([]);
  });
});

describe("the Reader's Outline", () => {
  it("lists every section in order with its nesting level", async () => {
    const view = await reader();
    expect(view.entries()).toEqual(["Chapter One", "Section Alpha", "Section Beta", "Chapter Two"]);
    expect(view.levels()).toEqual(["1", "2", "2", "1"]);
  });

  it("hints at each section's title on its entry", async () => {
    const view = await reader();
    expect(view.hints()).toEqual(["Chapter One", "Section Alpha", "Section Beta", "Chapter Two"]);
  });

  it("goes to a section's page on a click", async () => {
    const view = await reader();
    await view.click("Chapter Two");
    expect(view.box()).toBe("5");
    expect(view.drawn).toEqual([1, 5]);
  });

  it("marks no section before the first one starts", async () => {
    expect((await reader(BOOK, { page: 1 })).marked()).toEqual([]);
  });

  it("marks the last section that starts on or before the page, and follows paging", async () => {
    const view = await reader(BOOK, { page: 2 });
    expect(view.marked()).toEqual(["Chapter One"]);
    await view.next();
    expect(view.marked()).toEqual(["Section Beta"]);
    await view.next();
    expect(view.marked()).toEqual(["Section Beta"]);
    await view.previous();
    await view.previous();
    expect(view.marked()).toEqual(["Chapter One"]);
  });

  it("marks the section clicked when another starts on the same page, until the page changes", async () => {
    const view = await reader();
    await view.click("Section Alpha");
    expect(view.marked()).toEqual(["Section Alpha"]);
    await view.next();
    await view.previous();
    expect(view.marked()).toEqual(["Section Beta"]);
  });

  it("marks the section clicked on the page already shown", async () => {
    const view = await reader(BOOK, { page: 3 });
    await view.click("Section Alpha");
    expect(view.marked()).toEqual(["Section Alpha"]);
  });

  it("starts collapsed in a wide view, opens with its button and collapses with it", async () => {
    const view = await reader(BOOK, { width: 900 });
    await view.showMore();
    expect(view.sidebar()).toEqual({ shown: false, toggle: true, expanded: "false" });
    await view.toggle();
    expect(view.sidebar()).toEqual({ shown: true, toggle: true, expanded: "true" });
    await view.toggle();
    expect(view.sidebar()).toEqual({ shown: false, toggle: true, expanded: "false" });
  });

  it("starts collapsed in a narrow view and opens with its button", async () => {
    const view = await reader(BOOK, { width: 420 });
    await view.showMore();
    expect(view.sidebar()).toEqual({ shown: false, toggle: true, expanded: "false" });
    await view.toggle();
    expect(view.sidebar()).toEqual({ shown: true, toggle: true, expanded: "true" });
  });

  it("opens at the section clicked while the PDF was still loading", async () => {
    const openPdf = holdPdf();
    const view = await reader();
    await view.click("Chapter Two");
    await openPdf();
    expect(view.box()).toBe("5");
    expect(view.marked()).toEqual(["Chapter Two"]);
  });

  it("keeps the section clicked while the PDF loads when the sidebar is closed before it has", async () => {
    const openPdf = holdPdf();
    const view = await reader();
    await view.click("Chapter Two");
    await view.toggle();
    await openPdf();
    expect(view.box()).toBe("5");
  });

  it("stays collapsed in a wide view that the host had not laid out yet", async () => {
    const view = await reader(BOOK, { width: 0 });
    await view.showMore();
    await view.layOut(900);
    expect(view.sidebar()).toEqual({ shown: false, toggle: true, expanded: "false" });
  });

  it("stays as the human left it when the view is resized", async () => {
    const view = await reader(BOOK, { width: 900 });
    await view.showMore();
    await view.toggle();
    await view.toggle();
    await view.layOut(1000);
    expect(view.sidebar()).toMatchObject({ shown: false });
  });

  it("shows no sidebar and no button for a Book without an Outline", async () => {
    const view = await reader({ ...BOOK, sections: [] });
    await view.showMore();
    expect(view.sidebar()).toMatchObject({ shown: false, toggle: false });
  });
});

describe("the Reader draws what the server answers (#780)", () => {
  const myBooks = aLibrary({ id: "My_Books", name: "My Books" });
  const authors = ["Luciano Ramalho", "Guido van Rossum"];
  const headings = [
    { title: "Chapter One", page: 2, level: 1 },
    { title: "Section Alpha", page: 3, level: 2 },
    { title: "A Detail", page: 4, level: 3 },
    { title: "Chapter Two", page: 5, level: 1 },
  ];
  const text = ["Cover", ...headings.map(({ title }) => title)].map((line) => `${line}\n\f`).join("");

  let app: Connected;

  beforeAll(async () => {
    const pdf = { text, outlineSources: { pdfOutline: headings } };
    app = await connectStdio({ pin: "2026-07-28" }, [], {
      server: new FakeContentServer({
        info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
        books: { [myBooks.id]: [aBook({ id: 42, title: "Fluent Python", authors, formats: ["PDF"] })] },
        files: { "My_Books/42/PDF": new Uint8Array(3000).fill(7) },
        covers: {
          [coverKey(myBooks.id, 42)]: { bytes: new Uint8Array([0xff, 0xd8, 0x42, 0xff, 0xd9]), mimeType: "image/jpeg" },
        },
      }),
      providerOverrides: [{ token: BOOK_TEXT_SOURCE, value: new FakeBookTextSource({ "My_Books/42": { pdf } }) }],
    });
  });
  afterAll(() => app.close());

  /** The Reader on Book 42 as calibre_show_book answers it, every call of the view going to the real tools. */
  async function onServer() {
    const result = await app.client.callTool({ name: "calibre_show_book", arguments: { book_id: 42 } });
    const served: Opened["served"] = {
      result,
      callTool: (name, args) => app.client.callTool({ name, arguments: args }),
    };
    return reader(BOOK, { served });
  }

  it("shows the Book's authors in the header", async () => {
    const view = await onServer();
    await vi.waitFor(() => expect(view.byId("authors").textContent).toBe("Luciano Ramalho, Guido van Rossum"));
  });

  it("shows the Book's cover in the header", async () => {
    const view = await onServer();
    await vi.waitFor(() =>
      expect(view.byId("cover").children).toMatchObject([{ tag: "img", src: "data:image/jpeg;base64,/9hC/9k=" }]),
    );
  });

  it("shows the Outline's levels in the sidebar", async () => {
    const view = await onServer();
    await vi.waitFor(() => expect(view.levels()).toEqual(["1", "2", "3", "1"]));
  });
});
