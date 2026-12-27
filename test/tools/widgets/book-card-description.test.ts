// Widget view seam (#475): the served Book card's script runs in node:vm against a fake host and a stub
// DOM. The description lies on a flap of the dust jacket, folded away until the human pulls its tab.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BOOK_CARD_HTML } from "../../../src/tools/widgets/views.js";
import { StubElement, stubPage } from "./stub-dom.js";

interface Sent {
  id?: number;
  method?: string;
  params?: { name?: string };
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

/** calibre_book_card's answer for a Book with this description. */
const answer = (comments: string | null) => ({
  structuredContent: {
    library_id: "My_Books",
    link: "http://localhost:8080/#book_id=42",
    book: {
      book_id: 42,
      title: "Fluent Python",
      authors: [],
      formats: ["EPUB"],
      series: null,
      tags: [],
      rating: null,
      publisher: null,
      published: null,
      languages: [],
      identifiers: {},
      comments,
    },
    downloads: [],
    has_cover: false,
  },
  content: [],
});

/** The card drawn for a Book with this description, and what a human sees and presses on it. */
async function card(comments: string | null) {
  const page = stubPage();
  const sent: Sent[] = [];
  const parent = { postMessage: (message: Sent) => void sent.push(message) };
  const document = {
    ...page.document,
    createElementNS: (_namespace: string, tag: string) => new StubElement(tag),
    createDocumentFragment: () => new StubElement("fragment"),
  };
  class ResizeObserver {
    observe() {}
  }
  const script = /<script>([\s\S]*)<\/script>/.exec(BOOK_CARD_HTML)?.[1] ?? "";
  const window = Object.assign(page.window, { parent });
  runInNewContext(script, { window, document, ResizeObserver, setTimeout, clearTimeout });

  const post = async (message: object) => {
    page.post({ source: parent, data: { jsonrpc: "2.0", ...message } });
    await settle();
  };
  const reply = async (method: string, result: object) =>
    post({ id: sent.findLast((message) => message.method === method)?.id, result });
  const show = async (handle: string, description: string | null) => {
    await post({ method: "ui/notifications/tool-result", params: { structuredContent: { widget_handle: handle } } });
    await reply("tools/call", answer(description));
  };
  await reply("ui/initialize", { hostCapabilities: { message: {} } });
  await show("first", comments);

  const text = page.byId("flapText");
  return {
    show,
    pullTab: () => page.byId("flapTab").fire("click"),
    foldBack: () => page.byId("flapBack").fire("click"),
    tabShown: () => !page.byId("flapTab").hidden,
    tabExpanded: () => page.byId("flapTab").attributes.get("aria-expanded"),
    flapShown: () => !page.byId("flap").hidden,
    /** The description's elements: each one's tag and the text in it. */
    paragraphs: () => text.children.map((child) => [child.nodeName, child.textContent]),
    scrollTo: (top: number) => {
      text.scrollTop = top;
    },
    scrolled: () => text.scrollTop,
  };
}

describe("the Book card's description (#475)", () => {
  it("is folded away at first, behind a tab on the cover", async () => {
    const shown = await card("About Python.");
    expect(shown.tabShown()).toBe(true);
    expect(shown.tabExpanded()).toBe("false");
    expect(shown.flapShown()).toBe(false);
  });

  it("opens with the tab and folds back again", async () => {
    const shown = await card("About Python.\n- Types");
    shown.pullTab();
    expect(shown.flapShown()).toBe(true);
    expect(shown.tabExpanded()).toBe("true");
    expect(shown.paragraphs()).toEqual([
      ["P", "About Python."],
      ["P", "- Types"],
    ]);
    shown.foldBack();
    expect(shown.flapShown()).toBe(false);
    expect(shown.tabExpanded()).toBe("false");
  });

  it("shows markup in it as text, never as HTML", async () => {
    const shown = await card('Use <b>bold</b> &amp; <img src="x" onerror="alert(1)">');
    shown.pullTab();
    expect(shown.paragraphs()).toEqual([["P", 'Use <b>bold</b> &amp; <img src="x" onerror="alert(1)">']]);
  });

  it("leaves no tab and no flap on a Book without one", async () => {
    const shown = await card(null);
    expect(shown.tabShown()).toBe(false);
    expect(shown.flapShown()).toBe(false);
  });

  it("is folded back, from its first line, when the card shows another Book", async () => {
    const shown = await card("About Python.");
    shown.pullTab();
    shown.scrollTo(300);
    await shown.show("second", "About Rust.");
    expect(shown.flapShown()).toBe(false);
    shown.pullTab();
    expect(shown.scrolled()).toBe(0);
    expect(shown.paragraphs()).toEqual([["P", "About Rust."]]);
  });
});
