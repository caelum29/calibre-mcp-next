// Widget view seam (#714): the served Reader's own script runs in node:vm against a fake host, a stub DOM
// and a stub pdf.js of a few pages. The test reads the calls the view sends the bytes tool, the bytes
// pdf.js gets back, the pages it is asked to draw and the page box the human sees.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { READER_HTML } from "../../../src/tools/widgets/views.js";

const CHUNK = 512 * 1024;
/** The Handle of a file that changed since: the fake host refuses its bytes. */
const STALE = "stale";
/** The Handle of a file that changes once its first chunk is served. */
const CHANGING = "changing";
/** A 1,300 KiB PDF file: two whole chunks and a rest. */
const FILE = Uint8Array.from({ length: 1300 * 1024 }, (_, i) => i % 251);

/** calibre_reader's answer, as far as these tests need it: the PDF page it names. */
function placeResult(page: number) {
  const place = { library_id: "L", book_id: 42, title: "Fluent Python", authors: [], sections: [], page_starts: [] };
  const json = JSON.stringify({ ...place, page, offset: null, section: null, section_index: null, quote: null });
  const text = `[untrusted abcdef12]\n${json}\n[/untrusted abcdef12]`;
  return { content: [{ type: "resource", resource: { mimeType: "application/json", text } }] };
}

interface ToolCall {
  name: string;
  arguments: { handle: string; start: number; length: number };
}

interface Sent {
  id?: number;
  method?: string;
  params?: ToolCall & { appCapabilities?: { availableDisplayModes: string[] } };
}

/** An element as far as the Reader's script touches one. */
function stubElement() {
  const listeners = new Map<string, (event: object) => void>();
  const element = {
    dataset: {} as Record<string, string>,
    style: { setProperty: () => undefined },
    textContent: "",
    value: "",
    disabled: false,
    clientWidth: 612,
    width: 0,
    height: 0,
    className: "",
    children: [] as object[],
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
    setAttribute: () => undefined,
    appendChild: (child: object) => void element.children.push(child),
    replaceChildren: (...children: object[]) => void (element.children = children),
    blur: () => undefined,
    select: () => undefined,
    getContext: () => ({}),
    fire: (type: string) => listeners.get(type)?.({ target: element, preventDefault: () => undefined }),
  };
  return element;
}

/** Lets every answer the fake host queued arrive, and what the view does with it happen. */
async function settle() {
  for (let round = 0; round < 5; round += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

interface Transport {
  length: number;
  initialData: Uint8Array;
  requestDataRange: (begin: number, end: number) => void;
}

/** pdf.js as far as the Reader uses it: what it was opened with, what it was handed, what it drew. */
function pdfStub(pageCount: number) {
  const seen = {
    transport: undefined as Transport | undefined,
    handed: [] as { begin: number; bytes: number[] }[],
    drawn: [] as number[],
    textOf: [] as number[],
    options: undefined as object | undefined,
  };
  class PDFDataRangeTransport {
    constructor(
      readonly length: number,
      readonly initialData: Uint8Array,
    ) {}
    onDataRange(begin: number, chunk: Uint8Array) {
      seen.handed.push({ begin, bytes: Array.from(chunk) });
    }
  }
  class TextLayer {
    constructor(private readonly options: { textContentSource: { page: number } }) {}
    render() {
      seen.textOf.push(this.options.textContentSource.page);
      return Promise.resolve();
    }
    cancel() {}
  }
  const page = (n: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
    streamTextContent: () => ({ page: n }),
    render: () => {
      seen.drawn.push(n);
      return { promise: Promise.resolve(), cancel: () => undefined };
    },
  });
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: (options: { range: Transport }) => {
      seen.transport = options.range;
      seen.options = options;
      const getPage = (n: number) =>
        n >= 1 && n <= pageCount ? Promise.resolve(page(n)) : Promise.reject(new Error("Invalid page request."));
      return { promise: Promise.resolve({ numPages: pageCount, getPage }) };
    },
  };
  return { pdfjsLib, seen };
}

/** calibre_reader_bytes' answer, with the structuredContent a spec host hands a view. */
function chunkResult({ start, length }: ToolCall["arguments"], stripped: boolean) {
  const bytes = FILE.slice(start, start + length);
  return {
    content: [
      { type: "text", text: `${bytes.length} bytes from byte ${start} of ${FILE.length}: Book 42's PDF in Library L.` },
      { type: "resource", resource: { mimeType: "application/pdf", blob: Buffer.from(bytes).toString("base64") } },
    ],
    ...(stripped ? null : { structuredContent: { start, length: bytes.length, total_size: FILE.length } }),
  };
}

interface Shown {
  structuredContent?: { widget_handle: string | null; page: number };
  content: { type: "text"; text: string }[];
}

/** The text of a calibre_show_book result, as formatShownBook writes it. */
const shownText = (pageLine: string) =>
  ["Showing in the Reader, Library L:", "- Book 42: Fluent Python", "Format: PDF", pageLine, "Widget handle: h1"].join(
    "\n",
  );

const shown = (page: number): Shown => ({
  structuredContent: { widget_handle: "h1", page },
  content: [{ type: "text", text: shownText(`PDF page ${page} of 5. Its text runs from offset 0.`) }],
});

/** The Reader after `result`, on a host that answers every bytes call; `stripped` drops structuredContent. */
async function reader(result: Shown, { pageCount = 5, stripped = false, page = result.structuredContent?.page } = {}) {
  const elements = new Map<string, ReturnType<typeof stubElement>>();
  const byId = (id: string) => {
    const element = elements.get(id) ?? stubElement();
    elements.set(id, element);
    return element;
  };
  const sent: Sent[] = [];
  const listeners = new Map<string, (event: object) => void>();
  const host = (message: object) =>
    listeners.get("message")?.({ source: parent, data: { jsonrpc: "2.0", ...message } });
  const parent = {
    postMessage: (message: Sent) => {
      sent.push(message);
      const { id, method, params } = message;
      const { handle, start } = params?.arguments ?? {};
      if (handle === STALE || (handle === CHANGING && params?.name === "calibre_reader_bytes" && start !== 0)) {
        const content = [{ type: "text", text: "[invalid_handle] The Book's file changed since it was opened." }];
        setImmediate(() => host({ id, result: { content, isError: true } }));
        return;
      }
      if (method === "ui/initialize") {
        setImmediate(() => host({ id, result: { hostCapabilities: {}, hostContext: { theme: "dark" } } }));
      }
      if (method === "tools/call" && params) {
        const isPlace = params.name === "calibre_reader";
        setImmediate(() =>
          host({ id, result: isPlace ? placeResult(page ?? 3) : chunkResult(params.arguments, stripped) }),
        );
      }
    },
  };
  const window = {
    parent,
    devicePixelRatio: 1,
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
  };
  const root = { ...stubElement(), scrollHeight: 0, scrollWidth: 0 };
  const document = { getElementById: byId, createElement: stubElement, documentElement: root, body: stubElement() };
  class ResizeObserver {
    observe() {}
  }
  const { pdfjsLib, seen } = pdfStub(pageCount);
  const URL = { createObjectURL: () => "blob:worker" };
  const globals = { window, document, pdfjsLib, ResizeObserver, Blob, URL, atob, setTimeout, clearTimeout };
  // the view's own script is the last one, after pdf.js and its worker
  const script = [...READER_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  runInNewContext(script, globals);
  await settle();
  host({ method: "ui/notifications/tool-result", params: result });
  await settle();

  const act = async (id: string, event: string) => {
    byId(id).fire(event);
    await settle();
  };
  return {
    seen,
    // the calls of the bytes tool: the header and Outline have their own test (reader-outline.test.ts)
    calls: () => sent.flatMap((m) => (m.params?.name === "calibre_reader_bytes" ? [m.params] : [])),
    initialize: sent.find((m) => m.method === "ui/initialize")?.params,
    theme: root.dataset["theme"],
    box: () => `${byId("pageNo").value} / ${byId("pageCount").textContent}`,
    state: () => byId("reader").dataset["state"],
    nextTwiceAtOnce: async () => {
      byId("next").fire("click");
      await act("next", "click");
    },
    next: () => act("next", "click"),
    previous: () => act("prev", "click"),
    goTo: (page: string) => {
      byId("pageNo").value = page;
      return act("pageNo", "change");
    },
    ask: async (begin: number, end: number) => {
      seen.transport?.requestDataRange(begin, end);
      await settle();
    },
  };
}

const bytesCall = (start: number, length: number): ToolCall => ({
  name: "calibre_reader_bytes",
  arguments: { handle: "h1", start, length },
});

describe("the Reader opens the Book", () => {
  it("draws the page the result names, with its text over it, and shows its number of how many", async () => {
    const view = await reader(shown(3));
    expect(view.seen.drawn).toEqual([3]);
    expect(view.seen.textOf).toEqual([3]);
    expect(view.box()).toBe("3 / 5");
    expect(view.state()).toBe("loaded");
  });

  it("reads the Handle and the file's size from the text on a host that strips structuredContent", async () => {
    const { content } = shown(3);
    const view = await reader({ content }, { stripped: true });
    expect(view.calls()[0]).toEqual(bytesCall(0, CHUNK));
    expect(view.seen.transport?.length).toBe(FILE.length);
    expect(view.seen.drawn).toEqual([3]);
  });

  it("opens the page calibre_reader answers, not one the result's text names", async () => {
    const text = shownText("PDF page 2, page count unknown: the PDF's Book text could not be had.");
    const view = await reader({ content: [{ type: "text", text }] }, { page: 4 });
    expect(view.box()).toBe("4 / 5");
  });

  it("opens the last page when the PDF has fewer pages than the one asked for", async () => {
    const view = await reader(shown(250));
    expect(view.seen.drawn).toEqual([5]);
    expect(view.box()).toBe("5 / 5");
  });

  it("asks for no bytes without a Handle", async () => {
    const view = await reader({ structuredContent: { widget_handle: null, page: 3 }, content: [] });
    expect(view.calls()).toEqual([]);
  });

  it("declares the inline and fullscreen display modes and follows the host's theme", async () => {
    const view = await reader(shown(1));
    expect(view.initialize?.appCapabilities).toEqual({ availableDisplayModes: ["inline", "fullscreen"] });
    expect(view.theme).toBe("dark");
  });
});

describe("the Reader fetches the file", () => {
  it("opens pdf.js with the file's size and its first chunk", async () => {
    const view = await reader(shown(3));
    expect(view.calls()).toEqual([bytesCall(0, CHUNK)]);
    expect(view.seen.transport?.length).toBe(FILE.length);
    expect(Array.from(view.seen.transport?.initialData ?? [])).toEqual(Array.from(FILE.slice(0, CHUNK)));
  });

  it("answers a range pdf.js asks for with one call of the bytes tool", async () => {
    const view = await reader(shown(3));
    await view.ask(2 * CHUNK, FILE.length);
    expect(view.calls().slice(1)).toEqual([bytesCall(2 * CHUNK, FILE.length - 2 * CHUNK)]);
    expect(view.seen.handed).toEqual([{ begin: 2 * CHUNK, bytes: Array.from(FILE.slice(2 * CHUNK)) }]);
  });

  it("splits a range over 512 KiB into calls the bytes tool serves whole, handed over as one", async () => {
    const view = await reader(shown(3));
    await view.ask(CHUNK, FILE.length);
    expect(view.calls().slice(1)).toEqual([bytesCall(CHUNK, CHUNK), bytesCall(2 * CHUNK, FILE.length - 2 * CHUNK)]);
    expect(view.seen.handed).toEqual([{ begin: CHUNK, bytes: Array.from(FILE.slice(CHUNK)) }]);
  });

  it("leaves pdf.js to fetch the rest in the background, in chunks the bytes tool serves whole", async () => {
    const view = await reader(shown(3));
    // with a stream to wait for, pdf.js would turn its background fetch off
    expect(view.seen.options).toMatchObject({ rangeChunkSize: CHUNK, disableStream: true });
  });

  it("says it could not load the pages when the bytes tool refuses, and draws nothing", async () => {
    const view = await reader({ structuredContent: { widget_handle: STALE, page: 3 }, content: [] });
    expect(view.state()).toBe("error");
    expect(view.seen.drawn).toEqual([]);
  });

  it("says so too when a later chunk is refused, and hands pdf.js nothing for it", async () => {
    const view = await reader({ structuredContent: { widget_handle: CHANGING, page: 3 }, content: [] });
    expect(view.state()).toBe("loaded");
    await view.ask(CHUNK, 2 * CHUNK);
    expect(view.state()).toBe("error");
    expect(view.seen.handed).toEqual([]);
  });
});

describe("the Reader pages through the Book", () => {
  it("goes forward and back one page at a time", async () => {
    const view = await reader(shown(3));
    await view.next();
    expect(view.box()).toBe("4 / 5");
    await view.previous();
    await view.previous();
    expect(view.box()).toBe("2 / 5");
    expect(view.seen.drawn).toEqual([3, 4, 3, 2]);
  });

  it("stops at the first page and at the last one", async () => {
    const first = await reader(shown(1));
    await first.previous();
    expect(first.seen.drawn).toEqual([1]);
    const last = await reader(shown(5));
    await last.next();
    expect(last.seen.drawn).toEqual([5]);
    expect(last.box()).toBe("5 / 5");
  });

  it("draws only the page the human stops at when they page on before one is loaded", async () => {
    const view = await reader(shown(3));
    await view.nextTwiceAtOnce();
    expect(view.seen.drawn).toEqual([3, 5]);
    expect(view.seen.textOf).toEqual([3, 5]);
    expect(view.box()).toBe("5 / 5");
  });

  it("goes to the page typed in the page box", async () => {
    const view = await reader(shown(3));
    await view.goTo("5");
    expect(view.seen.drawn).toEqual([3, 5]);
  });

  it.each(["0", "6", "two", ""])("keeps the page for %j typed in the page box", async (typed) => {
    const view = await reader(shown(3));
    await view.goTo(typed);
    expect(view.seen.drawn).toEqual([3]);
    expect(view.box()).toBe("3 / 5");
  });
});
