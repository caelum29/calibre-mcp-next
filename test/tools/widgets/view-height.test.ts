// Widget view seam (#785): each served view's script runs in node:vm against a host that sizes the
// frame to the last height the view sent, as a real one does, so `scrollHeight` never falls below it.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { BOOK_CARD_HTML, COVER_BOARD_HTML, READER_HTML } from "../../../src/tools/widgets/views.js";

interface Sent {
  method?: string;
  params?: { height?: number };
}

/** An element as far as a view's script touches one before the host answers. */
function stubElement() {
  return {
    dataset: {} as Record<string, string>,
    style: { setProperty: () => undefined },
    classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false },
    textContent: "",
    value: "",
    addEventListener: () => undefined,
    setAttribute: () => undefined,
    appendChild: () => undefined,
    replaceChildren: () => undefined,
  };
}

/** The view of `html`, whose content the test makes taller or shorter. */
function view(html: string) {
  let content = 0;
  let frame = 0;
  const heights: number[] = [];
  const observers: (() => void)[] = [];
  const elements = new Map<string, ReturnType<typeof stubElement>>();
  const byId = (id: string) => {
    const element = elements.get(id) ?? stubElement();
    elements.set(id, element);
    return element;
  };
  const root = {
    ...stubElement(),
    get scrollHeight() {
      return Math.max(Math.ceil(content), frame);
    },
    scrollWidth: 700,
    getBoundingClientRect: () => ({ height: content }),
  };
  const parent = {
    postMessage: (message: Sent) => {
      if (message.method !== "ui/notifications/size-changed") return;
      frame = message.params?.height ?? 0;
      heights.push(frame);
    },
  };
  const window = { parent, devicePixelRatio: 1, addEventListener: () => undefined };
  const body = stubElement();
  const document = {
    getElementById: byId,
    createElement: stubElement,
    createElementNS: stubElement,
    createDocumentFragment: stubElement,
    documentElement: root,
    body,
  };
  class ResizeObserver {
    constructor(callback: () => void) {
      observers.push(callback);
    }
    observe() {}
  }
  // the view's own script is the last one, after the Reader's pdf.js and its worker
  const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].at(-1)?.[1] ?? "";
  const URL = { createObjectURL: () => "blob:worker" };
  const pdfjsLib = { GlobalWorkerOptions: {} };
  runInNewContext(script, { window, document, ResizeObserver, pdfjsLib, Blob, URL, atob, setTimeout, clearTimeout });

  return {
    heights,
    body,
    resizeTo: (height: number) => {
      content = height;
      for (const observer of observers) observer();
    },
  };
}

describe.each([
  { name: "the Reader", html: READER_HTML },
  { name: "the Book card", html: BOOK_CARD_HTML },
  { name: "the Cover board", html: COVER_BOARD_HTML },
])("the height $name reports", ({ html }) => {
  it("follows its content both ways, not the frame the host gave", () => {
    const shown = view(html);
    shown.resizeTo(900);
    shown.resizeTo(3200);
    shown.resizeTo(900);
    expect(shown.heights).toEqual([900, 3200, 900]);
  });

  it("is rounded up to a whole pixel, so the frame cuts nothing off", () => {
    const shown = view(html);
    shown.resizeTo(899.4);
    expect(shown.heights).toEqual([900]);
  });
});

describe("a collapsed Cover board", () => {
  it("reports height 0", () => {
    const shown = view(COVER_BOARD_HTML);
    shown.resizeTo(900);
    shown.body.dataset["collapsed"] = "1";
    shown.resizeTo(900);
    expect(shown.heights).toEqual([900, 0]);
  });
});
