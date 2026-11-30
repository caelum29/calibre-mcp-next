// `pnpm isbn:eval`: runs the add path's ISBN scan over every Book of one live Library and sorts the
// Books into buckets against their stored ISBNs (#236). Run by hand on a machine with Calibre, never
// in CI. Read-only: it builds the Content Server's read port and the text extractor, no write port.
//
//   CALIBRE_MCP_SERVER_URL=http://localhost:8080 \
//   pnpm isbn:eval --library Programming_Books --out ~/calibre-reports/isbn-eval.md [--limit 20]
//
// The report holds the Library's titles and text, so it goes to --out outside this repository; only
// the bucket counts reach stdout. Progress and the run time go to stderr.
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { createContentServer } from "../src/adapters/content-server/content-server.js";
import { createLocalTextExtractor, findConverters } from "../src/adapters/converters/local-text-extractor.js";
import { loadSettings } from "../src/adapters/runtime/env-settings.js";
import { evaluateIsbns, outPathOutside, renderCounts, renderReport } from "./lib/isbn-eval.mjs";

const REPO_ROOT = join(import.meta.dirname, "..");

function fail(message: string): never {
  process.stderr.write(`isbn-eval: ${message}\n`);
  process.exit(1);
}

/** The run's options from the command line; a missing one ends the run with its usage. */
function options() {
  const { values } = parseArgs({
    options: { library: { type: "string" }, out: { type: "string" }, limit: { type: "string" } },
  });
  const { library, out, limit } = values;
  if (!library || !out) fail("usage: pnpm isbn:eval --library <Library ID> --out <report path> [--limit <n>]");
  const count = limit === undefined ? undefined : Number(limit);
  if (count !== undefined && !(Number.isInteger(count) && count > 0)) {
    fail(`--limit ${limit} is not a positive whole number`);
  }
  return { library, out, limit: count };
}

/** One progress line on stderr, rewritten after each Book. */
const onProgress = (done: number, total: number) => process.stderr.write(`\r${done}/${total} Books`);

/**
 * Creates the report's folder and a placeholder file before the run, so a path that cannot be written
 * fails now, not after hours of conversion. A symlinked folder may still lead into the repository:
 * its real path is checked too.
 */
async function claimReportFile(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const real = join(await realpath(dirname(path)), basename(path));
  const outside = outPathOutside(real, { repoRoot: await realpath(REPO_ROOT), cwd: "/" });
  if (!outside.ok) fail(outside.error);
  await writeFile(path, "# ISBN eval: running\n");
}

async function main(): Promise<void> {
  const { library, out, limit } = options();
  // pnpm runs the script in the package folder; INIT_CWD is where the user typed the command
  const path = outPathOutside(out, { repoRoot: REPO_ROOT, cwd: process.env["INIT_CWD"] ?? process.cwd() });
  if (!path.ok) fail(path.error);
  await claimReportFile(path.value);
  // the read port only: the eval never writes to Calibre
  const server = createContentServer(loadSettings(process.env));
  const extractor = createLocalTextExtractor({ converters: findConverters(process.env) });
  const started = Date.now();
  const run = await evaluateIsbns({ server, extractor }, { libraryId: library, limit, onProgress });
  if (!run.ok) fail(`listing the Books of ${library} failed: ${run.error.code}`);
  await writeFile(path.value, renderReport(run.value));
  const seconds = Math.round((Date.now() - started) / 1000);
  process.stderr.write(`\n${run.value.books.length} Books in ${seconds} s; report: ${path.value}\n`);
  process.stdout.write(renderCounts(run.value.counts));
}

await main();
