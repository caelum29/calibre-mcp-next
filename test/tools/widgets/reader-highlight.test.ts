// Widget view seam (#718): the quote calibre_show_book passes as `highlight` is marked on the page the
// Reader opened. The served script runs in node:vm against a fake host, a stub DOM and a stub pdf.js whose
// pages have known text; the test reads what the human sees in each text layer span, whether the view
// scrolled to the mark, and the status the view keeps for the Reader state (#719).
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { READER_HTML } from "../../../src/tools/widgets/views.js";

/** A tiny PDF file: the first chunk is all of it. */
const FILE = Uint8Array.from({ length: 600 }, (_, i) => i % 251);

interface TextItem {
  str: string;
  hasEOL?: boolean;
}

/** Page 2 says the same words twice, the first time across a line end and with extra spaces. */
const TEXT: Record<number, TextItem[]> = {
  1: [{ str: "Intro to Python" }],
  2: [{ str: "The keeper counted", hasEOL: true }, { str: "the   ships at dusk. The keeper counted the ships again." }],
  3: [{ str: "an inter-", hasEOL: true }, { str: "national treaty was signed." }],
  4: [{ str: "Nothing to see here" }],
  5: [{ str: "He said \u201Cit\u2019s fine\u201D and left." }],
  6: [{ str: "The \uFB01rst o\uFB03ce opened." }],
  7: [{ str: "A final officer." }],
  8: [{ str: "The committee approved the annual budget report after", hasEOL: true }, { str: "a long debate." }],
  9: [{ str: "Run it with --force at -40 degrees, with the prefix pre\u2010 and no more." }],
};

interface Sent {
  id?: number;
  method?: string;
}

/** An element as far as the Reader's script touches one. */
function stubElement(tag = "div") {
  const listeners = new Map<string, (event: object) => void>();
  const element = {
    tag,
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
    scrolledTo: 0,
    addEventListener: (type: string, listener: (event: object) => void) => void listeners.set(type, listener),
    setAttribute: () => undefined,
    appendChild: (child: object) => void element.children.push(child),
    replaceChildren: (...children: object[]) => void (element.children = children),
    scrollIntoView: () => void (element.scrolledTo += 1),
    focus: () => undefined,
    blur: () => undefined,
    select: () => undefined,
    getContext: () => ({}),
    fire: (type: string) => listeners.get(type)?.({ target: element, preventDefault: () => undefined }),
  };
  return element;
}

type Element = ReturnType<typeof stubElement>;

const isElement = (child: object): child is Element => "tag" in child;

const textOf = (node: object): string => ("data" in node && typeof node.data === "string" ? node.data : "");

/** What the human reads in a text layer's span: its text, with a marked run in [brackets]. */
const rendered = (div: Element): string =>
  div.children.length === 0
    ? div.textContent
    : div.children.map((child) => (isElement(child) ? `[${child.textContent}]` : textOf(child))).join("");

async function settle() {
  for (let round = 0; round < 8; round += 1) {
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  }
}

const pdfPage = (n: number) => ({
  getViewport: ({ scale }: { scale: number }) => ({ width: 612 * scale, height: 792 * scale, scale }),
  streamTextContent: () => ({ page: n }),
  getTextContent: () => Promise.resolve({ items: TEXT[n] ?? [] }),
  render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
});

/** pdf.js as far as the Reader uses it: pages with known text, and the text layers it was asked for. */
function pdfStub() {
  const layers: { page: number; textDivs: Element[] }[] = [];
  class PDFDataRangeTransport {
    constructor(
      readonly length: number,
      readonly initialData: Uint8Array,
    ) {}
    onDataRange() {}
  }
  class TextLayer {
    textDivs: Element[] = [];
    constructor(private readonly options: { textContentSource: { page: number } }) {}
    render() {
      const { page } = this.options.textContentSource;
      for (const item of TEXT[page] ?? []) {
        const div = stubElement("span");
        div.textContent = item.str;
        this.textDivs.push(div);
      }
      layers.push({ page, textDivs: this.textDivs });
      return Promise.resolve();
    }
    cancel() {}
  }
  const pdfjsLib = {
    GlobalWorkerOptions: {},
    PDFDataRangeTransport,
    TextLayer,
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: Object.keys(TEXT).length,
        getPage: (n: number) => Promise.resolve(pdfPage(n)),
      }),
    }),
  };
  return { pdfjsLib, layers };
}

interface Result {
  structuredContent?: object;
  content: { type: "text"; text: string }[];
}

/** What calibre_reader answers of the place; without it, what the result's structuredContent says. */
interface Place {
  page?: number;
  highlight?: string | null;
}

/** calibre_reader's answer, as far as these tests need it: the PDF page and the quote to mark. */
function placeResult({ page = 2, highlight = null }: Place) {
  const book = { library_id: "L", book_id: 42, title: "Fluent Python", authors: [], sections: [], page_starts: [] };
  const json = JSON.stringify({ ...book, page, offset: null, section: null, section_index: null, quote: highlight });
  const text = `[untrusted abcdef12]\n${json}\n[/untrusted abcdef12]`;
  return [{ type: "resource", resource: { mimeType: "application/json", text } }];
}

/** The Reader on `result`, on a host that answers every call of its own. */
async function reader(result: Result, place: Place = result.structuredContent ?? {}) {
  const elements = new Map<string, Element>();
  const byId = (id: string) => {
    const element = elements.get(id) ?? stubElement();
    elements.set(id, element);
    return element;
  };
  const listeners = new Map<string, (event: object) => void>();
  const host = (message: object) =>
    listeners.get("message")?.({ source: parent, data: { jsonrpc: "2.0", ...message } });
  const parent = {
    postMessage: ({ id, method, params }: Sent & { params?: { name?: string } }) => {
      if (method === "ui/initialize") {
        setImmediate(() => host({ id, result: { hostCapabilities: {}, hostContext: { theme: "dark" } } }));
      }
      if (method !== "tools/call") return;
      const content =
        params?.name === "calibre_reader_bytes"
          ? [
              { type: "text", text: `${FILE.length} bytes from byte 0 of ${FILE.length}: Book 42's PDF in Library L.` },
              {
                type: "resource",
                resource: { mimeType: "application/pdf", blob: Buffer.from(FILE).toString("base64") },
              },
            ]
          : placeResult(place);
      setImmediate(() => host({ id, result: { content, structuredContent: { start: 0, total_size: FILE.length } } }));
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
  const { pdfjsLib, layers } = pdfStub();
  const globals = {
    window,
    document,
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
  host({ method: "ui/notifications/tool-result", params: result });
  await settle();
  const act = async (id: string, event = "click") => {
    byId(id).fire(event);
    await settle();
  };
  return {
    /** The text layer of the page drawn last, as the human reads it. */
    spans: () => (layers.at(-1)?.textDivs ?? []).map((div) => rendered(div)),
    /** Every mark the view put in the text layers, whichever page. */
    marks: () => layers.flatMap(({ textDivs }) => textDivs.flatMap((div) => div.children.filter(isElement))),
    status: () => byId("reader").dataset["highlight"],
    next: () => act("next"),
    previous: () => act("prev"),
    goTo: (page: number) => {
      byId("pageNo").value = String(page);
      return act("pageNo", "change");
    },
    find: async (query: string) => {
      await act("findToggle");
      byId("findInput").value = query;
      await act("findInput", "input");
    },
  };
}

const opened = (page: number, highlight?: string): Result => ({
  structuredContent: { widget_handle: "h1", page, highlight: highlight ?? null },
  content: [],
});

describe("the Reader marks the highlight", () => {
  it("marks a quote that runs over a line end and extra spaces, the first match only", async () => {
    const view = await reader(opened(2, "counted the ships"));
    expect(view.spans()).toEqual([
      "The keeper [counted]",
      "[the   ships] at dusk. The keeper counted the ships again.",
    ]);
  });

  it.each(["COUNTED   the\nships", "counted the ships"])("ignores case and white space of %j", async (quote) => {
    const view = await reader(opened(2, quote));
    expect(view.spans()[0]).toBe("The keeper [counted]");
  });

  it("marks a word broken by a hyphen at a line end", async () => {
    const view = await reader(opened(3, "international treaty"));
    expect(view.spans()).toEqual(["an [inter-]", "[national treaty] was signed."]);
  });

  it("finds a quote written with straight quotes in the curly ones of the page", async () => {
    const view = await reader(opened(5, 'said "it\'s fine"'));
    expect(view.spans()).toEqual(["He [said \u201Cit\u2019s fine\u201D] and left."]);
  });

  it("scrolls the mark into view once, and says the highlight was found", async () => {
    const view = await reader(opened(2, "counted the ships"));
    expect(view.status()).toBe("found");
    expect(view.marks().map((mark) => mark.scrolledTo)).toEqual([1, 0]);
  });

  it("marks nothing for a quote the page does not hold, and keeps 'not found'", async () => {
    const view = await reader(opened(4, "counted the ships"));
    expect(view.marks()).toEqual([]);
    expect(view.status()).toBe("not found");
  });

  it("looks on the opened page only, not on the ones after it", async () => {
    const view = await reader(opened(1, "counted the ships"));
    expect(view.status()).toBe("not found");
    await view.goTo(2);
    expect(view.marks()).toEqual([]);
    expect(view.status()).toBe("not found");
  });

  it("keeps the mark on its page while the human pages away and back", async () => {
    const view = await reader(opened(2, "counted the ships"));
    await view.next();
    expect(view.marks().filter((mark) => mark.className.includes("quote"))).toHaveLength(2);
    await view.previous();
    expect(view.spans()[0]).toBe("The keeper [counted]");
    expect(view.status()).toBe("found");
  });

  it("keeps the mark when a search is closed", async () => {
    const view = await reader(opened(2, "counted the ships"));
    await view.find("keeper");
    await view.find("");
    expect(view.spans()[0]).toBe("The keeper [counted]");
  });

  it("marks the quote calibre_reader answers on a host that strips structuredContent", async () => {
    const lines = [
      "Showing in the Reader, Library L:",
      "- Book 42: Fluent Python",
      "Format: PDF",
      "PDF page 2 of 5. Its text runs from offset 0.",
      `Highlight: ${JSON.stringify("Intro to Python")}`,
      "The Reader will mark it on this page if the page's text holds it; the server did not search for it.",
      "Widget handle: h1",
    ];
    const answered = { page: 2, highlight: "counted\nthe ships" };
    const view = await reader({ content: [{ type: "text", text: lines.join("\n") }] }, answered);
    expect(view.spans()[0]).toBe("The keeper [counted]");
  });

  it("marks nothing and keeps no status without a highlight", async () => {
    const view = await reader(opened(2));
    expect(view.marks()).toEqual([]);
    expect(view.status()).toBeUndefined();
  });
});

describe("the Reader marks the highlight when its spans are not all there (#718)", () => {
  it("says 'not marked', not 'not found', for a page that holds the quote but whose text layer dropped spans", async () => {
    const original = TEXT[4];
    // a text layer with a span the page's text has no string for: none of its spans can be told from the text
    Reflect.set(TEXT, 4, [{ str: "Rare words" }, { str: "and more words" }, { id: "marked" }]);
    try {
      const view = await reader(opened(4, "rare words and more"));
      expect(view.marks()).toEqual([]);
      expect(view.status()).toBe("not marked");
    } finally {
      Reflect.set(TEXT, 4, original);
    }
  });
});

describe("the Reader strips an ellipsis at the edges of the quote before matching (#756)", () => {
  it.each([
    "\u2026counted the ships\u2026",
    "...counted the ships...",
    "\u2026 counted the ships ...",
    "\u2026\u2026counted the ships....",
  ])("marks the same words for %j as for the bare quote", async (quote) => {
    const view = await reader(opened(2, quote));
    expect(view.spans()).toEqual([
      "The keeper [counted]",
      "[the   ships] at dusk. The keeper counted the ships again.",
    ]);
    expect(view.status()).toBe("found");
  });

  it.each(["\u2026counted the ships", "counted the ships\u2026", "...counted the ships", "counted the ships..."])(
    "marks a quote with an ellipsis at one end only: %j",
    async (quote) => {
      const view = await reader(opened(2, quote));
      expect(view.status()).toBe("found");
    },
  );

  it.each(["counted \u2026 ships", "counted ... ships"])(
    "keeps an ellipsis inside the quote, so %j is not on a page without one",
    async (quote) => {
      const view = await reader(opened(2, quote));
      expect(view.marks()).toEqual([]);
      expect(view.status()).toBe("not found");
    },
  );

  it.each(["\u2026", " \u2026\u2026 ", "...", "\u2026 ... \u2026"])(
    "marks nothing and settles 'not found' for a quote of only ellipsis: %j",
    async (quote) => {
      const view = await reader(opened(2, quote));
      expect(view.marks()).toEqual([]);
      expect(view.status()).toBe("not found");
    },
  );

  it("strips the edges of a quote of a host that strips structuredContent too", async () => {
    const answered = { page: 2, highlight: "\u2026counted\nthe ships\u2026" };
    const view = await reader({ content: [{ type: "text", text: "Widget handle: h1" }] }, answered);
    expect(view.spans()[0]).toBe("The keeper [counted]");
  });
});

describe("the Reader compares letters and digits alone (#779)", () => {
  it.each([
    {
      title: "a ligature of the page against its letters",
      page: 6,
      quote: "first office",
      spans: ["The [\uFB01rst o\uFB03ce] opened."],
    },
    {
      title: "a ligature of the quote against the page's letters",
      page: 7,
      quote: "\uFB01nal o\uFB03cer",
      spans: ["A [final officer]."],
    },
    {
      title: "a quote that starts and ends inside a ligature",
      page: 6,
      quote: "irst of",
      spans: ["The [\uFB01rst o\uFB03]ce opened."],
    },
    {
      title: "a quote that differs only in punctuation",
      page: 2,
      quote: "counted, the: ships!",
      spans: ["The keeper [counted]", "[the   ships] at dusk. The keeper counted the ships again."],
    },
    {
      title: "the full stop the page has at the quote's end",
      page: 2,
      quote: "counted the ships at dusk.",
      spans: ["The keeper [counted]", "[the   ships at dusk.] The keeper counted the ships again."],
    },
    {
      title: "the quotation mark the page has at the quote's start",
      page: 5,
      quote: "\"it's fine",
      spans: ["He said [\u201Cit\u2019s fine]\u201D and left."],
    },
  ])("marks $title", async ({ page, quote, spans }) => {
    const view = await reader(opened(page, quote));
    expect(view.spans()).toEqual(spans);
  });

  it.each(["\u2014", "?!", "- -"])("finds no quote without a letter or a digit: %j", async (quote) => {
    const view = await reader(opened(2, quote));
    expect(view.marks()).toEqual([]);
    expect(view.status()).toBe("not found");
  });
});

describe("the Reader keeps a hyphen at a quote's edge inside the mark (#779)", () => {
  it.each([
    { quote: "--force at", marked: "Run it with [--force at] -40 degrees, with the prefix pre\u2010 and no more." },
    { quote: "-40 degrees", marked: "Run it with --force at [-40 degrees], with the prefix pre\u2010 and no more." },
    { quote: "prefix pre-", marked: "Run it with --force at -40 degrees, with the [prefix pre\u2010] and no more." },
  ])("marks all of $quote", async ({ quote, marked }) => {
    const view = await reader(opened(9, quote));
    expect(view.spans()).toEqual([marked]);
  });
});

describe("the Reader marks the quote's start alone (#779)", () => {
  it("marks its first 40 letters and digits when the whole of 41 is not on the page", async () => {
    const view = await reader(opened(8, "The committee approved the annual budget reporX"));
    expect(view.spans()).toEqual(["[The committee approved the annual budget repor]t after", "a long debate."]);
  });

  it("marks a long quote's start when it runs past the end of the page", async () => {
    const quote = "The committee approved the annual budget report after a long debate, and then it adjourned.";
    const view = await reader(opened(8, quote));
    expect(view.spans()).toEqual(["[The committee approved the annual budget repor]t after", "a long debate."]);
  });

  it("marks nothing for a quote of 40 letters and digits that is not on the page", async () => {
    const view = await reader(opened(8, "The committee approved the annual budget repoX"));
    expect(view.marks()).toEqual([]);
    expect(view.status()).toBe("not found");
  });
});
