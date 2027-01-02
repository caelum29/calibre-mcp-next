// The Figure source reader over poppler (#965): the contract against the real programs, then what poppler is asked
// and how each way it can end comes back, with stand-in programs.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createLocalFigureSourceReader } from "../../../src/adapters/converters/local-figure-source-reader.js";
import { findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import type { FigureProgram } from "../../../src/domain/book-text/extraction-error.js";
import { describeFigureSourceReaderContract } from "../../contracts/figure-source-reader.contract.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";
import { buildPdf } from "../../fixtures/books/pdf.js";

const installed = findConverters(process.env);
const noPoppler = installed.pdftotext === undefined || installed.pdfimages === undefined;

describeFigureSourceReaderContract(
  "poppler (needs poppler)",
  (missing) =>
    createLocalFigureSourceReader({ converters: { ...installed, ...(missing && { [missing]: undefined }) } }),
  { skip: noPoppler },
);

describe.skipIf(noPoppler)("the Figure source reader, a page with a bare label (needs poppler)", () => {
  it("reads the words of that page with their places", async () => {
    const bytes = await buildPdf({
      pages: [
        { items: [{ text: "An opening page.", at: [60, 60] }] },
        { items: [{ text: "Figure 2.1", at: [60, 300] }] },
      ],
    });
    const reader = createLocalFigureSourceReader({ converters: installed });
    const read = await reader.read({ file: { format: "pdf", bytes } });
    const lines = read.ok ? read.value.layout?.get(2)?.lines.map((line) => line.text) : undefined;
    expect([read.ok && [...(read.value.layout?.keys() ?? [])], lines]).toEqual([[2], ["Figure 2.1"]]);
  });
});

const root = mkdtempSync(join(tmpdir(), "figure-sources-"));
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const file = { format: "pdf", bytes: new TextEncoder().encode("%PDF") };
const BARE_LABELS = "Text.\fFigure 1.1\f\fText.\fFigure 1.2\f";
const LIST = [
  "page   num  type   width height color comp bpc  enc interp  object ID x-ppi y-ppi size ratio",
  "--------------------------------------------------------------------------------------------",
  "   2     0 image     640   480  rgb     3   8  jpeg   no         9  0   200   200 10K 1.1%",
  "",
].join("\n");
const ONE_RASTER = [{ page: 2, num: 0, type: "image", width: 640, height: 480, xPpi: 200, yPpi: 200 }];

/** Stand-ins for both programs in a folder of their own: shell scripts that log their arguments, then run `body`. */
function standIns(name: string, { pdfimages = `cat "$0.out"`, pdftotext = "exit 0" } = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const install = (program: string, body: string) => {
    const bin = join(dir, program);
    writeFileSync(bin, `#!/bin/sh\necho "$@" >> "$0.args"\n${body}\n`);
    chmodSync(bin, 0o755);
    return bin;
  };
  const converters = { pdftotext: install("pdftotext", pdftotext), pdfimages: install("pdfimages", pdfimages) };
  writeFileSync(`${converters.pdfimages}.out`, LIST);
  /** The runs of `program`, each temporary folder written as DIR. */
  const runs = (program: FigureProgram) =>
    readFileSync(`${converters[program]}.args`, "utf8")
      .trimEnd()
      .split("\n")
      .map((run) => run.replaceAll(/\S*calibre-mcp-next-figures-[^/\s]+/g, "DIR"));
  return { converters, runs };
}

const failure = (detail: string) => ({
  ok: false,
  error: { code: "extraction_failed", retryable: false, format: "pdf", detail },
});

describe.skipIf(process.platform === "win32")("the Figure source reader, what it asks poppler", () => {
  it("lists the images, and reads the layout once over the range of the pages with a bare label", async () => {
    const { converters, runs } = standIns("asks");
    await createLocalFigureSourceReader({ converters }).read({ file, pageText: BARE_LABELS });
    expect([runs("pdfimages"), runs("pdftotext")]).toEqual([
      ["-list DIR/book.pdf"],
      ["-enc UTF-8 -bbox-layout -f 2 -l 5 DIR/book.pdf DIR/layout.html"],
    ]);
  });

  it("runs no pdftotext for a given page text without a bare label", async () => {
    const { converters } = standIns("asks-no-layout");
    await createLocalFigureSourceReader({ converters }).read({ file, pageText: "Text." });
    expect(existsSync(`${converters.pdftotext}.args`)).toBe(false);
  });

  it("asks pdftotext for the page text when the caller has none, as the Book text is asked for", async () => {
    const { converters, runs } = standIns("asks-text", { pdftotext: 'printf "Text." > "$4"' });
    const read = await createLocalFigureSourceReader({ converters }).read({ file });
    expect([runs("pdftotext"), read]).toEqual([
      ["-enc UTF-8 DIR/book.pdf DIR/book.txt"],
      { ok: true, value: { pageText: "Text.", rasters: ONE_RASTER, layout: undefined } },
    ]);
  });
});

describe.skipIf(process.platform === "win32")("the Figure source reader, when poppler fails", () => {
  it.each([
    ["ends with an error", 'echo "Syntax Error: no pages" >&2; exit 1', "Syntax Error: no pages"],
    ["is killed", "kill -9 $$", "pdfimages exited with code none (killed)"],
    ["lists more than is read", `yes "${"x".repeat(50)}" | head -c 2000`, "pdfimages listed too many images"],
  ])("fails when pdfimages %s", async (name, pdfimages, detail) => {
    const { converters } = standIns(name.replaceAll(" ", "-"), { pdfimages });
    const reader = createLocalFigureSourceReader({ converters, maxListChars: 1000 });
    expect(await reader.read({ file, pageText: "Text." })).toEqual(failure(detail));
  });

  it("fails when pdftotext writes no text", async () => {
    const { converters } = standIns("no-text");
    const read = await createLocalFigureSourceReader({ converters }).read({ file });
    expect(read).toEqual(failure("pdftotext wrote no text"));
  });

  it("fails as pdftotext does when it cannot read the file", async () => {
    const { converters } = standIns("damaged", { pdftotext: 'echo "Syntax Error: no xref" >&2; exit 1' });
    expect(await createLocalFigureSourceReader({ converters }).read({ file })).toEqual({
      ok: false,
      error: { code: "file_corrupted", retryable: false, format: "pdf", detail: "Syntax Error: no xref" },
    });
  });

  it.each<[string, string, number?]>([
    ["fails", "exit 1"],
    ["fails in time", "exit 1", 20_000],
    ["is out of time", "exec sleep 20"],
  ])("leaves the layout out when only that run %s", async (name, pdftotext, totalMs) => {
    const { converters } = standIns(`layout-${name.replaceAll(" ", "-")}`, { pdftotext });
    const reader = createLocalFigureSourceReader({ converters, timeoutMs: 2000 });
    expect(await reader.read({ file, pageText: BARE_LABELS, totalMs })).toEqual({
      ok: true,
      value: { pageText: BARE_LABELS, rasters: ONE_RASTER, layout: undefined },
    });
  });

  it("is out of time when pdfimages is", async () => {
    const { converters } = standIns("slow-list", { pdfimages: "exec sleep 20" });
    expect(
      await createLocalFigureSourceReader({ converters, timeoutMs: 1000 }).read({ file, pageText: "Text." }),
    ).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 1 },
    });
  });

  it("is out of time when its runs together take longer than the whole read may", async () => {
    // each alone is in time: the list ends after 1.5 seconds, and half a second is left for the layout
    const { converters, runs } = standIns("total", {
      pdfimages: 'sleep 1.5; cat "$0.out"',
      pdftotext: "exec sleep 20",
    });
    const reader = createLocalFigureSourceReader({ converters, timeoutMs: 15_000 });
    const started = performance.now();
    expect(await reader.read({ file, pageText: BARE_LABELS, totalMs: 2000 })).toEqual({
      ok: false,
      error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 2 },
    });
    expect(runs("pdftotext")).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(15_000);
  });

  it("fails when no temporary copy can be written", async () => {
    const { converters } = standIns("no-copy");
    vi.stubEnv("TMPDIR", join(root, "no-such-folder"));
    const read = await createLocalFigureSourceReader({ converters }).read({ file, pageText: "Text." });
    expect(read).toEqual(failure("its temporary copy could not be written"));
  });

  it("names a program that went away after the server started", async () => {
    const { converters } = standIns("gone");
    rmSync(converters.pdfimages);
    expect(await createLocalFigureSourceReader({ converters }).read({ file, pageText: "Text." })).toEqual({
      ok: false,
      error: { code: "converter_missing", retryable: false, format: "pdf", converter: "pdfimages" },
    });
  });

  it("leaves no temporary file behind", async () => {
    // a folder of its own: other test files read Figures at the same time
    const temporary = join(root, "temporary");
    mkdirSync(temporary);
    vi.stubEnv("TMPDIR", temporary);
    const { converters, runs } = standIns("clean", { pdfimages: "exit 1" });
    await createLocalFigureSourceReader({ converters }).read({ file, pageText: "Text." });
    expect([runs("pdfimages"), readdirSync(temporary)]).toEqual([["-list DIR/book.pdf"], []]);
  });
});

describe.skipIf(process.platform === "win32")("the Figure source reader, stopped", () => {
  it.each(["the call is cancelled", "the server shuts down"])(
    "kills pdfimages and fails as aborted when %s",
    async (why) => {
      const slow = slowConverter(join(root, why.replaceAll(" ", "-")), "pdfimages");
      const [call, shutdown] = [new AbortController(), new AbortController()];
      const converters = { pdftotext: join(root, "never-run"), pdfimages: slow.bin };
      const reader = createLocalFigureSourceReader({ converters, signal: shutdown.signal });
      const read = reader.read({ file, pageText: "Text.", signal: call.signal });
      const pids = await slow.started();
      (why === "the call is cancelled" ? call : shutdown).abort();
      expect(await read).toEqual({
        ok: false,
        error: { code: "conversion_aborted", retryable: true, format: "pdf" },
      });
      expect(await allGone([pids.converter, pids.worker])).toBe(true);
    },
  );

  it("fails as aborted when the call is cancelled during the layout run", async () => {
    const slow = slowConverter(join(root, "slow-layout-run"), "pdftotext");
    const { pdfimages } = standIns("layout-cancelled").converters;
    const call = new AbortController();
    const reader = createLocalFigureSourceReader({ converters: { pdftotext: slow.bin, pdfimages } });
    const read = reader.read({ file, pageText: BARE_LABELS, signal: call.signal });
    await slow.started();
    call.abort();
    expect(await read).toMatchObject({ ok: false, error: { code: "conversion_aborted" } });
  });
});
