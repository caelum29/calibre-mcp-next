// The browser half of `pnpm reader:draw` (#761): the served Reader HTML in an iframe of a stand-in host
// page in headless Chrome, driven until it is drawn, then screenshotted.
import { setTimeout as sleep } from "node:timers/promises";
import { type Browser, chromium, type Frame, type Page } from "playwright-core";
import type { Drawing, DrawOptions } from "./reader-draw.mjs";
import { type HostedResult, type ReaderHost, readerHost, type ViewMessage } from "./reader-host.mjs";
import type { JsonObject } from "./tool-eval/case.mjs";

const INLINE_WIDTH = 700; // about a chat column
const PANE_WIDTH = 1200;
const HEIGHT = 900;
const STEP_TIMEOUT_MS = 90_000; // a search reads every page of a long Book

/** The host page: one iframe for the view, whose messages go to `toHost` in Node. */
const HOST_PAGE = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><body style="margin:0">
<script>
let view;
addEventListener("message", (ev) => { if (view && ev.source === view.contentWindow) window.toHost(ev.data); });
window.standIn = {
  // made with its srcdoc, so the one load event is the view's: an empty frame fires one of its own
  load: (html) => new Promise((resolve) => {
    view = document.createElement("iframe");
    view.style.cssText = "display:block;border:0;width:100%;height:100px";
    view.onload = () => resolve();
    view.srcdoc = html;
    document.body.append(view);
  }),
  post: (message) => view.contentWindow.postMessage(message, "*"),
  size: (height) => { view.style.height = height; },
};
</script>`;

/** Put first in the view: counts what tells apart a drawn page from one still on its way. */
const PROBE = `<script>
const probe = { received: 0, started: 0, done: 0 };
addEventListener("message", () => { probe.received += 1; });
addEventListener("DOMContentLoaded", () => {
  const layer = pdfjsLib.TextLayer.prototype, render = layer.render;
  layer.render = function () {
    probe.started += 1;
    return render.call(this).finally(() => { probe.done += 1; });
  };
});
window.readerDraw = () => {
  const el = (id) => document.getElementById(id);
  const box = document.querySelector("#sheet .page");
  return {
    ...probe,
    state: el("reader").dataset.state,
    scrollHeight: document.documentElement.scrollHeight,
    widthDrawn: !!box && Math.abs(parseFloat(box.style.width) - el("sheet").clientWidth) <= 1,
    textSpans: document.querySelectorAll("#sheet .textLayer span").length,
    page: el("pageNo").value,
    pageCount: el("pageCount").textContent,
    highlight: el("reader").dataset.highlight,
    pane: el("pane").getAttribute("aria-pressed"),
    offersMore: !el("more").hidden,
    hasOutline: !el("outlineToggle").hidden,
    outlineOpen: !el("outline").hidden,
    findCount: el("findCount").textContent,
    findNote: el("findNote").textContent,
    failure: el("failedText").textContent,
  };
};
</script>`;

/** What `readerDraw()` reads in the view. */
interface ViewFacts {
  received: number;
  started: number;
  done: number;
  state: string;
  scrollHeight: number;
  widthDrawn: boolean;
  textSpans: number;
  page: string;
  pageCount: string;
  highlight?: string;
  pane: string;
  offersMore: boolean;
  hasOutline: boolean;
  outlineOpen: boolean;
  findCount: string;
  findNote: string;
  failure: string;
}

/** What to draw. */
export interface DrawPlan extends DrawOptions {
  html: string;
  result: HostedResult;
  /** Whether the result carries a quote for the view to mark. */
  highlighted: boolean;
  callTool: (name: string, args: JsonObject) => Promise<object>;
  /** Where the screenshot goes. */
  screenshot: string;
  /** Aborted on Ctrl+C: the browser is closed. */
  signal: AbortSignal;
}

/** The page with the view in it, and what the drawing waits for. */
interface Stage {
  page: Page;
  consoleErrors: readonly string[];
  view: Frame;
  host: ReaderHost;
  posted: () => number;
  facts: () => Promise<ViewFacts>;
}

/** Headless Chrome as installed: playwright-core downloads no browser. */
async function launch(): Promise<Browser> {
  try {
    // signals are the script's: Playwright's own handlers would exit before the server and the copy are gone
    return await chromium.launch({ channel: "chrome", handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
  } catch (error) {
    const said = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new Error(`reader:draw needs Google Chrome installed: ${said}`, { cause: error });
  }
}

/** Calls `fn` of the host page with `value`: a string given to evaluate is an expression, so the value goes in it. */
const inPage = (page: Page, fn: string, value: unknown) => page.evaluate(`${fn}(${JSON.stringify(value)})`);

/** Opens the host page and loads the view into it. */
async function openStage(browser: Browser, plan: DrawPlan): Promise<Stage> {
  const widthIn = (mode: string) => plan.width ?? (mode === "fullscreen" ? PANE_WIDTH : INLINE_WIDTH);
  const page = await browser.newPage({
    viewport: { width: widthIn("inline"), height: HEIGHT },
    colorScheme: plan.theme,
    deviceScaleFactor: 2,
  });
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => void consoleErrors.push(error.message));
  let posted = 0;
  const fit = async () => {
    const full = host.displayMode === "fullscreen";
    const width = widthIn(host.displayMode);
    if (page.viewportSize()?.width !== width) await page.setViewportSize({ width, height: HEIGHT });
    // inline, the frame is as tall as the view says it is; in the pane it fills the window and scrolls
    await inPage(page, "standIn.size", full ? "100vh" : `${host.height ?? 100}px`);
  };
  const host = readerHost({
    result: plan.result,
    callTool: plan.callTool,
    theme: plan.theme,
    // as Claude Desktop hands a view its result
    strip: true,
    post: async (message) => {
      await fit();
      posted += 1;
      await inPage(page, "standIn.post", message);
    },
  });
  await page.exposeFunction("toHost", async (message: ViewMessage) => {
    await host.receive(message);
    await fit();
  });
  await page.setContent(HOST_PAGE);
  await inPage(
    page,
    "standIn.load",
    plan.html.replace("<head>", () => `<head>${PROBE}`),
  );
  const view = await (await page.$("iframe"))?.contentFrame();
  if (!view) throw new Error("the view's frame did not load");
  return {
    page,
    consoleErrors,
    view,
    host,
    posted: () => posted,
    facts: () => view.evaluate<ViewFacts>("readerDraw()"),
  };
}

/** What the view must show before the drawing goes on. */
type Wanted = Partial<Pick<DrawPlan, "highlighted" | "fullscreen" | "search">>;

/** What the drawing still waits for; nothing once the view is drawn or has failed. */
async function missing({ host, posted, facts }: Stage, wanted: Wanted): Promise<string | undefined> {
  if (host.pending > 0) return "the answer to a tool call";
  const view = await facts();
  if (view.received !== posted()) return "a message on its way to the view";
  if (view.state === "error") return undefined;
  const waits: [boolean, string][] = [
    [view.state !== "loaded", "the page to be drawn"],
    [view.started === 0 || view.done !== view.started, "the text layer"],
    [!view.widthDrawn, "the redraw at the new width"],
    [!!wanted.highlighted && !view.highlight, "the highlight"],
    [!!wanted.fullscreen && view.pane !== "true", "the pane"],
    [wanted.search !== undefined && (view.findCount === "" || view.findNote !== ""), "the search"],
    [!wanted.fullscreen && host.height !== view.scrollHeight, "the height of the view"],
  ];
  return waits.find(([waiting]) => waiting)?.[1];
}

/** Waits until nothing is missing; what still is when the time runs out. */
async function settle(stage: Stage, wanted: Wanted, signal: AbortSignal): Promise<string | undefined> {
  const deadline = Date.now() + STEP_TIMEOUT_MS;
  for (;;) {
    signal.throwIfAborted();
    const lacks = await missing(stage, wanted);
    if (lacks === undefined || Date.now() > deadline) return lacks;
    await sleep(20);
  }
}

/** Presses what the options ask for, one after the other; what the view still lacked, when something never came. */
async function operate(stage: Stage, plan: DrawPlan): Promise<string | undefined> {
  const { signal, highlighted, more, outline, fullscreen, search } = plan;
  // each step adds to what is waited for, so a later step also waits for the earlier ones
  const wanted: Wanted = { highlighted };
  const press = [
    // the Outline button is not in the short view, so in chat --outline presses "Show more" first
    (more || (outline && !fullscreen)) &&
      (async () => {
        if ((await stage.facts()).offersMore) await stage.view.click("#more");
      }),
    fullscreen &&
      (async () => {
        wanted.fullscreen = true;
        await stage.view.click("#pane");
      }),
    outline &&
      (async () => {
        const view = await stage.facts();
        if (view.hasOutline && !view.outlineOpen) await stage.view.click("#outlineToggle");
      }),
    search !== undefined &&
      (async () => {
        wanted.search = search;
        await stage.view.click("#findToggle");
        await stage.view.fill("#findInput", search);
      }),
  ].filter((step) => step !== false);
  let lacked = await settle(stage, wanted, signal);
  for (const step of press) {
    // a failed view takes no more input
    if (lacked !== undefined || (await stage.facts()).state === "error") return lacked;
    await step();
    lacked = await settle(stage, wanted, signal);
  }
  return lacked;
}

/** Draws the Reader, does what the options ask, takes the screenshot and says what the view shows. */
export async function drawReader(plan: DrawPlan): Promise<Drawing> {
  const browser = await launch();
  const close = () => void browser.close();
  plan.signal.addEventListener("abort", close, { once: true });
  try {
    plan.signal.throwIfAborted();
    const stage = await openStage(browser, plan);
    const timedOut = await operate(stage, plan);
    // the pane scrolls within itself, so a mark below the fold is brought into the picture
    if (plan.fullscreen) {
      await stage.view.evaluate(
        '(document.querySelector("mark.quote") ?? document.querySelector("mark.current"))?.scrollIntoView({ block: "center" })',
      );
    }
    await stage.page.screenshot({ path: plan.screenshot, fullPage: !plan.fullscreen, animations: "disabled" });
    const view = await stage.facts();
    const count = view.findCount.split("/").at(-1)?.trim();
    return {
      state: view.state,
      page: view.page,
      pageCount: view.pageCount,
      textSpans: view.textSpans,
      highlight: plan.highlighted ? (view.highlight ?? "not known") : undefined,
      matches: plan.search === undefined ? undefined : Number(count) || 0,
      failure: view.state === "error" ? view.failure : undefined,
      timedOut,
      consoleErrors: stage.consoleErrors,
      refused: stage.host.refused,
      screenshot: plan.screenshot,
    };
  } finally {
    plan.signal.removeEventListener("abort", close);
    await browser.close();
  }
}
