// `pnpm reader:draw` (#761): draws the Reader in headless Chrome on a calibre_show_book result of this
// repo's server against its own copy of the Test library, and reports what it shows (docs/test-library.md).
// Exit code 1: a bad command line, a tool error, a failed view or a wait that ran out of time.
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { z } from "zod";
import { drawReader } from "./lib/reader-browser.mjs";
import { drawingFailed, formatReport, type DrawArgs, parseDrawArgs } from "./lib/reader-draw.mjs";
import { withTestLibraryServer } from "./lib/test-library/serve.mjs";
import { wrappedCalibreServer } from "./lib/test-library/spawner.mjs";
import { connectClient } from "./lib/tool-eval/server-tools.mjs";
import type { ServerSpawner } from "../test/fakes/write-session.js";

const REPO_ROOT = join(import.meta.dirname, "..");
const SHOTS = join(REPO_ROOT, "reports", "reader");

const print = (text: string) => process.stdout.write(`${text}\n`);
const log = (line: string) => process.stderr.write(`${line}\n`);

/** What this script reads of the server's answers. */
const shownWire = z.object({ book_id: z.number(), highlight: z.string().nullable() });
const uiWire = z.object({ ui: z.object({ resourceUri: z.string() }) });
const htmlWire = z.object({ text: z.string() });

/** calibre-server, its start failure naming what reader:draw needs. */
function namingWhatItNeeds(spawner: ServerSpawner): ServerSpawner {
  return {
    start: (args, base) =>
      spawner.start(args, base).catch((error: unknown) => {
        const said = error instanceof Error ? error.message : String(error);
        throw new Error(`reader:draw needs calibre-server, run through calibre-debug (CALIBRE_DEBUG): ${said}`, {
          cause: error,
        });
      }),
  };
}

/** Whether the view will say what it did with `quote`: not for one it ignores whole, yes for one that is only an ellipsis. */
function viewAnswersQuote(quote: string): boolean {
  // as the view trims it: `…`, or three dots or more
  const rest = quote.replaceAll(/\.{3,}|\u2026/g, " ");
  return /[^\s\-\u00ad\u2010\u2011]/.test(rest) || (rest.trim() === "" && quote.trim() !== "");
}

/** Calls calibre_show_book against `base` and draws its result; resolves the exit code. */
async function draw(base: string, options: Exclude<DrawArgs, { error: string }>, signal: AbortSignal) {
  signal.throwIfAborted();
  const client = await connectClient(REPO_ROOT, base, {});
  const close = () => void client.close();
  signal.addEventListener("abort", close, { once: true });
  try {
    const { tools } = await client.listTools();
    const result = await client.callTool({ name: "calibre_show_book", arguments: options.args });
    if (result.isError === true) {
      log(result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n"));
      return 1;
    }
    // the view the tool names, as a host finds it
    const { ui } = uiWire.parse(tools.find((tool) => tool.name === "calibre_show_book")?._meta);
    const { contents } = await client.readResource({ uri: ui.resourceUri });
    const shown = shownWire.parse(result.structuredContent);
    await mkdir(SHOTS, { recursive: true });
    const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
    const drawing = await drawReader({
      ...options,
      html: htmlWire.parse(contents[0]).text,
      result,
      highlighted: viewAnswersQuote(shown.highlight ?? ""),
      callTool: (name, args) => client.callTool({ name, arguments: args }),
      screenshot: join(SHOTS, `book${shown.book_id}-${stamp}.png`),
      signal,
    });
    print(formatReport({ ...drawing, screenshot: relative(REPO_ROOT, drawing.screenshot) }));
    return drawingFailed(drawing) ? 1 : 0;
  } finally {
    signal.removeEventListener("abort", close);
    await client.close();
  }
}

/** The whole run; the server and the copy of the Test library are gone when it resolves. */
async function main(): Promise<number> {
  const options = parseDrawArgs(process.argv.slice(2));
  if ("error" in options) {
    log(`reader:draw: ${options.error}`);
    return 1;
  }
  const abort = new AbortController();
  // Ctrl+C closes what runs, so the finally blocks stop the server and delete the copy
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(name, () => abort.abort(new Error(`stopped by ${name}`)));
  }
  try {
    return await withTestLibraryServer(
      {
        source: join(REPO_ROOT, "assets", "test-library"),
        tmpRoot: tmpdir(),
        spawner: namingWhatItNeeds(wrappedCalibreServer(process.env)),
      },
      (base) => draw(base, options, abort.signal),
    );
  } catch (error) {
    const said: unknown = abort.signal.aborted ? abort.signal.reason : error;
    log(`reader:draw failed: ${said instanceof Error ? said.message : String(said)}`);
    return 1;
  }
}

process.exitCode = await main();
