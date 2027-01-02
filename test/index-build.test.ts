// `index build` in this process, with the hash embedder and a stand-in converter: what it writes, its exit code and
// what it leaves in the Server log. test/e2e/index-build.test.ts runs it as the process it is, and stops it.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIndexFiles } from "../src/adapters/index-store/index-files.js";
import { createSqliteIndexStore } from "../src/adapters/index-store/sqlite-index-store.js";
import { createSystemClock } from "../src/adapters/runtime/system-clock.js";
import { hashEmbedder } from "./fakes/hash-embedder.js";
import { createTransformersEmbedder } from "../src/adapters/models/transformers-embedder.js";
import { createModelFiles } from "../src/adapters/storage/model-files.js";
import { runCommandLine } from "../src/cli.js";
import { runIndexBuild } from "../src/index-build.js";
import type { LoadedRuntime } from "../src/load-runtime.js";
import { quickConverter, startBuildCalibre, type BuildCalibreOptions } from "./fakes/build-calibre.js";
import type { ReplayServer } from "./fakes/replay-server.js";
import { aLoadedRuntime, fakeSettings } from "./helpers.js";
import { createJsonlLog } from "../src/adapters/log/jsonl-log.js";

const GIB = 1024 ** 3;
const BUILD = 'node "/checkout/dist/main.js" index build';
const DOWNLOAD = 'node "/checkout/dist/main.js" models download';

let temp: string;
let calibre: ReplayServer;
let logged: string[];

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "cmcp-build-"));
  logged = [];
});
afterEach(async () => {
  await calibre.close();
  rmSync(temp, { recursive: true, force: true });
});

const serve = async (options: Partial<BuildCalibreOptions> = {}) => {
  calibre = await startBuildCalibre({ found: { "": [9, 7, 4], "authors:dickens": [7] }, ...options });
};

const runtimeOf = (over: Partial<LoadedRuntime> = {}): LoadedRuntime =>
  aLoadedRuntime({
    settings: { ...fakeSettings, serverUrl: calibre.url },
    dataDir: { root: () => join(temp, "data") },
    modelsDir: join(temp, "models"),
    converters: { ebookConvert: quickConverter(join(temp, "bin")) },
    log: createJsonlLog({
      write: (line) => void logged.push(line.slice(line.indexOf("{"))),
      now: () => new Date("2026-11-26T16:09:45.000Z"),
      pid: 1,
      home: temp,
      logLevel: "info",
    }),
    ...over,
  });

/** Runs `index build` with these flags, on a disk with room. */
async function build(flags: string[], over: Partial<LoadedRuntime> = {}, free = 500 * GIB) {
  const written: string[] = [];
  const write = (text: string) => void written.push(...text.split("\n"));
  const code = await runIndexBuild(flags, runtimeOf(over), { write, freeBytes: async () => free });
  return { code, written };
}

/** The Index as another process opens it. */
const openIndex = () =>
  createSqliteIndexStore({
    files: createIndexFiles({ dataDir: join(temp, "data"), embedder: hashEmbedder.description }),
    clock: createSystemClock(),
  });

const start = () => [
  `Content Server: ${calibre.url}`,
  `Data directory: ${join(temp, "data")}`,
  `Models folder: ${join(temp, "models")}`,
];
const INDEX_FILE = /^ {2}\/.*\/data\/library-indexes\/test-library-[\da-f]{12}\.sqlite$/;

describe.skipIf(process.platform === "win32")("index build", () => {
  it("says where it works, then each Book and the numbers, and has nothing to do the next time", async () => {
    await serve();
    await expect(build([])).resolves.toEqual({
      code: 0,
      written: [
        ...start(),
        "Library test-library: 3 Books to index, 0 already in the Index.",
        "1 of 3: Book 9, 1 Chunk",
        "2 of 3: Book 7, 1 Chunk",
        "3 of 3: Book 4, 1 Chunk",
        "3 Books added, 0 skipped, 0 remaining.",
      ],
    });
    await expect(build([])).resolves.toEqual({
      code: 0,
      written: [
        ...start(),
        "Library test-library: the Index holds all of the 3 Books, so there is nothing to do.",
        "0 Books added, 0 skipped, 0 remaining.",
      ],
    });
  });

  it("leaves the Index in one file", async () => {
    await serve();
    await build([]);
    expect(readdirSync(join(temp, "data", "library-indexes"))).toEqual([
      expect.stringMatching(/^test-library-[\da-f]{12}\.sqlite$/),
    ]);
  });

  it("is what the command line runs", async () => {
    await serve({ libraries: ["a", "b"] });
    const written: string[] = [];
    await expect(runCommandLine(["index", "build", "--fast"], runtimeOf(), (text) => written.push(text))).resolves.toBe(
      1,
    );
    expect(written.join("\n")).toMatch(/^index build takes no --fast\./);
  });

  it("indexes a Selection, and makes it again with --again", async () => {
    await serve();
    const first = await build(["--library", "test-library", "--within", "authors:dickens"]);
    expect(first.written.slice(3)).toEqual([
      "Library test-library: 1 Book to index, 0 already in the Index.",
      "1 of 1: Book 7, 1 Chunk",
      "1 Book added, 0 skipped, 0 remaining.",
    ]);
    const again = await build(["--within=authors:dickens", "--again"]);
    expect(again.written.slice(3)).toEqual([
      "Library test-library: 1 Book to make again.",
      "1 of 1: Book 7, 1 Chunk",
      "1 Book added, 0 skipped, 0 remaining.",
    ]);
  });

  it("names the Books it skips by reason, ends with 0, and keeps the run in the Server log", async () => {
    await serve({
      intercept: (target) =>
        /^\/get\/epub\/7\//i.test(target) ? { status: 404, body: "No epub format for the book 7" } : undefined,
    });
    const { code, written } = await build([]);
    expect(code).toBe(0);
    expect(written.slice(5)).toEqual([
      "2 of 3: Book 7 skipped: the file of its EPUB is gone from the Library",
      "3 of 3: Book 4, 1 Chunk",
      "2 Books added, 1 skipped, 0 remaining.",
      "  Book 7: the file of its EPUB is gone from the Library",
    ]);
    const runs: unknown = JSON.parse(`[${logged.filter((line) => line.includes('"msg":"index ')).join(",")}]`);
    const libraryId = "test-library";
    expect(runs).toMatchObject([
      { msg: "index run started", lvl: "info", meta: { libraryId, books: 3, selected: 3, again: false } },
      {
        msg: "index book failed",
        lvl: "warn",
        meta: { libraryId, bookId: 7, errorCode: "format_file_missing", cause: "book" },
      },
      { msg: "index run ended", lvl: "info", meta: { libraryId, added: 2, skipped: 1, remaining: 0 } },
    ]);
    expect(runs).not.toHaveProperty("2.meta.stopped");
  });

  it("writes as index build, and ends with 1 when its Index is gone", async () => {
    let holder: string | undefined;
    await serve({
      intercept: (target) => {
        // while the run is at its second Book
        if (!/^\/get\/epub\/7\//i.test(target)) return undefined;
        const other = openIndex();
        const refused = other.claim("test-library", { writer: "another", booksTotal: 1 });
        if (!refused.ok && refused.error.code === "index_busy") holder = refused.error.writer?.holder;
        other.close();
        rmSync(join(temp, "data", "library-indexes"), { recursive: true });
        return undefined;
      },
    });
    const startedAt = performance.now();
    const { code, written } = await build([]);
    expect({ code, holder }).toEqual({ code: 1, holder: `index build (process ${process.pid})` });
    expect(written).toContain("1 Book added, 0 skipped, 2 remaining.");
    const ended = logged.find((line) => line.includes("index run ended")) ?? "";
    expect(ended).toContain('"stopped":"index_missing"');
    const ms = Number(/"durationMs":(\d+)/.exec(ended)?.[1]);
    expect(ms).toBeLessThanOrEqual(Math.ceil(performance.now() - startedAt));
  });

  it("refuses while another run writes, and logs no start of a run that did not begin", async () => {
    await serve();
    const other = openIndex();
    const claim = other.claim("test-library", { writer: "index build", booksTotal: 9 });
    const { code, written } = await build([]);
    if (claim.ok) claim.value.release();
    other.close();
    expect({ code, started: logged.some((line) => line.includes("index run started")) }).toEqual({
      code: 1,
      started: false,
    });
    expect(written.slice(3).join("\n")).toContain(`index build (process ${process.pid})`);
  });

  it("says that an expression selects no Book", async () => {
    await serve();
    const { code, written } = await build(["--within", "title:nothing"]);
    expect({ code, line: written[3] }).toEqual({ code: 0, line: "Library test-library: no Book is selected." });
  });

  it("asks which Library when the Content Server serves several", async () => {
    await serve({ libraries: ["novels", "manuals"] });
    await expect(build([])).resolves.toEqual({
      code: 1,
      written: [
        ...start(),
        "The Content Server serves several Libraries: name one with --library. Library IDs: novels, manuals.",
      ],
    });
  });

  it("says that a Library is not served", async () => {
    await serve();
    const { code, written } = await build(["--library", "novels"]);
    expect({ code, line: written[3] }).toEqual({
      code: 1,
      line: 'The Content Server serves no Library "novels". Library IDs: test-library.',
    });
  });

  it("refuses without the models, with the whole command that downloads them", async () => {
    await serve();
    const embedder = createTransformersEmbedder({ files: createModelFiles(join(temp, "models")) });
    const { code, written } = await build([], { embedder });
    expect(code).toBe(1);
    expect(written.slice(3)).toEqual([
      "These files of the search models are missing:",
      ...["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"].map(
        (file) => `  ${join(temp, "models", "Xenova/multilingual-e5-small", file)}`,
      ),
      "Download the search models first:",
      `  ${DOWNLOAD}`,
    ]);
  });

  it("refuses on a disk with less than 5 GiB, with both numbers, and asks the Content Server nothing", async () => {
    await serve();
    await expect(build([], {}, 5 * GIB - 1)).resolves.toMatchObject({ code: 1 });
    const { written } = await build([], {}, 1.25 * GIB);
    expect(written.slice(3)).toEqual([
      `Not enough room in ${join(temp, "data")}: index build asks for 5.0 GiB of free space and 1.3 GiB are free.`,
    ]);
    expect(calibre.requests).toEqual([]);
  });

  it("starts with exactly 5 GiB free", async () => {
    await serve();
    await expect(build([], {}, 5 * GIB)).resolves.toMatchObject({ code: 0 });
  });

  it("names the Index file to delete for --again without --within", async () => {
    await serve();
    const { code, written } = await build(["--again"]);
    expect(code).toBe(1);
    expect(written).toEqual([
      ...start(),
      "--again makes the Books of a Selection again, so it needs --within <expression>.",
      "To make the whole Library again, delete its Index, then run index build without --again:",
      expect.stringMatching(INDEX_FILE),
      "Delete the files of the same name that end in -wal and -shm too, if they are there.",
    ]);
  });

  it.each([
    [[], "The Content Server serves several Libraries: name one with --library. Library IDs: novels, manuals."],
    [["--library", "novel"], 'The Content Server serves no Library "novel". Library IDs: novels, manuals.'],
  ])("says why --again %j means no Library, and that the folder holds every Index", async (flags, why) => {
    await serve({ libraries: ["novels", "manuals"] });
    const { code, written } = await build(["--again", ...flags]);
    expect(code).toBe(1);
    expect(written.slice(3)).toEqual([
      why,
      "--again makes the Books of a Selection again, so it needs --within <expression>.",
      "To make the whole Library again, delete only the Index of that Library, then run index build without --again.",
      "This folder holds one Index per Library, each named after its Library ID:",
      `  ${join(temp, "data", "library-indexes")}`,
      "Delete the files of the same name that end in -wal and -shm too, if they are there.",
      "With the --library <id> of a served Library, and the Content Server running, this message names the file.",
    ]);
  });

  it("names the Index file of the Library that --again names", async () => {
    await serve({ libraries: ["novels", "manuals"] });
    const { written } = await build(["--again", "--library", "manuals"]);
    expect(written[5]).toMatch(/library-indexes\/manuals-[\da-f]{12}\.sqlite$/);
  });

  it("names an Index that cannot be used, and the command that builds it anew", async () => {
    await serve();
    await build([]);
    const other = { ...aLoadedRuntime().embedder, description: { model: "another", dimension: 384 } };
    const { code, written } = await build([], { embedder: other });
    expect(code).toBe(1);
    expect(written[3]).toMatch(/^The Index .+ is of another model: hash .+, not another .+\.$/);
    expect(written.at(-1)).toBe(`  ${BUILD}`);
  });
});
