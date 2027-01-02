// The PDF image reader over poppler (#967): the contract against the real programs, a page that is turned, then what
// poppler is asked and how each way it can end comes back, with stand-in programs.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createLocalPdfImageReader } from "../../../src/adapters/converters/local-pdf-image-reader.js";
import { findConverters } from "../../../src/adapters/converters/local-text-extractor.js";
import type { OpenedPdf } from "../../../src/app/ports/converters.js";
import type { DrawProgram, ExtractionError } from "../../../src/domain/book-text/extraction-error.js";
import type { BboxPage } from "../../../src/domain/figures/band.js";
import type { FigureView } from "../../../src/domain/figures/figure-view.js";
import type { Result } from "../../../src/domain/kernel/result.js";
import { describePdfImageReaderContract, pngSize } from "../../contracts/pdf-image-reader.contract.js";
import { allGone, killStartedConverters, slowConverter } from "../../fakes/slow-converter.js";
import { buildPdf } from "../../fixtures/books/pdf.js";

const installed = findConverters(process.env);
const noPoppler =
  installed.pdftotext === undefined || installed.pdfimages === undefined || installed.pdftoppm === undefined;

describePdfImageReaderContract(
  "poppler (needs poppler)",
  (missing) => createLocalPdfImageReader({ converters: { ...installed, ...(missing && { [missing]: undefined }) } }),
  { skip: noPoppler },
);

const read = <T>(bytes: Uint8Array, call: (pdf: OpenedPdf) => Promise<T>) =>
  createLocalPdfImageReader({ converters: installed }).open({ file: { format: "pdf", bytes } }, call);

describe.skipIf(noPoppler)("the PDF image reader, files that are not plain (needs poppler)", () => {
  it("crops a page that is turned over its displayed width", async () => {
    const bytes = await buildPdf({ pages: [{ turned: true, lines: ["Turned."] }] });
    const crop: FigureView = { kind: "crop", page: 1, top: 0, bottom: 421, width: 842 };
    const drawn = await read(bytes, (pdf) => pdf.draw(crop, 842));
    expect(drawn.ok && drawn.value.ok && pngSize(drawn.value.value)).toEqual([842, 421]);
  });

  it("says a locked file is encrypted, whatever it is asked for", async () => {
    const bytes = await buildPdf({ pages: [{ lines: ["Locked."] }], userPassword: "secret" });
    const done = await read(bytes, async (pdf) => [await pdf.words(1), await pdf.draw({ kind: "page", page: 1 }, 100)]);
    const error = { code: "file_encrypted", retryable: false, format: "pdf" };
    expect(done).toEqual({
      ok: true,
      value: [
        { ok: false, error },
        { ok: false, error },
      ],
    });
  });
});

const root = mkdtempSync(join(tmpdir(), "pdf-images-"));
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  killStartedConverters();
  rmSync(root, { recursive: true, force: true });
});

const file = { format: "pdf", bytes: new TextEncoder().encode("%PDF") };

/** Stand-ins for the programs in a folder of their own: shell scripts that log their arguments, then run `body`. */
function standIns(name: string, bodies: Partial<Record<DrawProgram, string>> = {}) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  const install = (program: DrawProgram) => {
    const bin = join(dir, program);
    writeFileSync(bin, `#!/bin/sh\necho "$@" >> "$0.args"\n${bodies[program] ?? "exit 0"}\n`);
    chmodSync(bin, 0o755);
    return bin;
  };
  const converters = {
    pdftotext: install("pdftotext"),
    pdfimages: install("pdfimages"),
    pdftoppm: install("pdftoppm"),
  };
  /** The runs of `program`, each temporary folder written as DIR. */
  const runs = (program: DrawProgram) =>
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
const PAGE: FigureView = { kind: "page", page: 4 };
const RASTER: FigureView = { kind: "raster", page: 4, image: 12 };
const CROP: FigureView = { kind: "crop", page: 4, top: 100, bottom: 400, width: 600 };

describe.skipIf(process.platform === "win32")("the PDF image reader, what it asks poppler", () => {
  interface Asked {
    what: string;
    program: DrawProgram;
    call: (pdf: OpenedPdf) => Promise<Result<BboxPage | Uint8Array | undefined, ExtractionError>>;
    args: string;
  }
  it.each<Asked>([
    {
      what: "the words of one page",
      program: "pdftotext",
      call: (pdf) => pdf.words(4),
      args: "-enc UTF-8 -bbox -f 4 -l 4 DIR/book.pdf -",
    },
    {
      what: "one page",
      program: "pdftoppm",
      call: (pdf) => pdf.draw(PAGE, 1024),
      args: "-png -singlefile -f 4 -l 4 -scale-to 1024 DIR/book.pdf DIR/page",
    },
    {
      what: "a part of a page",
      program: "pdftoppm",
      call: (pdf) => pdf.draw(CROP, 1200),
      args: "-png -singlefile -f 4 -l 4 -r 144 -y 200 -H 600 DIR/book.pdf DIR/page",
    },
    {
      what: "a part of a page higher than it is wide",
      program: "pdftoppm",
      call: (pdf) => pdf.draw({ ...CROP, top: 100, bottom: 820 }, 1440),
      args: "-png -singlefile -f 4 -l 4 -r 144 -y 200 -H 1440 DIR/book.pdf DIR/page",
    },
    {
      what: "the rasters of one page",
      program: "pdfimages",
      call: (pdf) => pdf.draw(RASTER, 1024),
      args: "-png -f 4 -l 4 DIR/book.pdf DIR/raster-4",
    },
  ])("asks for $what", async ({ what, program, call, args }) => {
    const { converters, runs } = standIns(`asks-${what.replaceAll(" ", "-")}`);
    await createLocalPdfImageReader({ converters }).open({ file }, call);
    expect(runs(program)).toEqual([args]);
  });

  it("gives the raster of the number it was asked for", async () => {
    const { converters } = standIns("number", { pdfimages: 'printf first > "$7-000.png"; printf mine > "$7-012.png"' });
    const done = await createLocalPdfImageReader({ converters }).open({ file }, (pdf) => pdf.draw(RASTER, 1024));
    expect(done.ok && done.value.ok && new TextDecoder().decode(done.value.value)).toBe("mine");
  });
});

describe.skipIf(process.platform === "win32")("the PDF image reader, when poppler fails", () => {
  it.each<{ it: string; view: FigureView; bodies?: Partial<Record<DrawProgram, string>>; detail: string }>([
    { it: "has no raster of that number", view: RASTER, detail: "the page has no such image" },
    { it: "draws nothing", view: PAGE, detail: "pdftoppm wrote no image" },
    {
      it: "cannot read the images",
      view: RASTER,
      bodies: { pdfimages: 'echo "Syntax Error" >&2; exit 1' },
      detail: "Syntax Error",
    },
    { it: "breaks off", view: PAGE, bodies: { pdftoppm: 'echo "No memory" >&2; exit 2' }, detail: "No memory" },
  ])("fails when it $it", async ({ it: name, view, bodies, detail }) => {
    const { converters } = standIns(name.replaceAll(" ", "-"), bodies);
    const done = await createLocalPdfImageReader({ converters }).open({ file }, (pdf) => pdf.draw(view, 100));
    expect(done).toEqual({ ok: true, value: failure(detail) });
  });

  it("fails as pdftotext does when it cannot read the words", async () => {
    const { converters } = standIns("damaged", { pdftotext: 'echo "Syntax Error: no xref" >&2; exit 1' });
    const done = await createLocalPdfImageReader({ converters }).open({ file }, (pdf) => pdf.words(1));
    expect(done).toMatchObject({ value: { ok: false, error: { code: "file_corrupted" } } });
  });

  it("can be tried again when a program was killed", async () => {
    const { converters } = standIns("killed", { pdftoppm: "kill -9 $$" });
    const done = await createLocalPdfImageReader({ converters }).open({ file }, (pdf) => pdf.draw(PAGE, 100));
    expect(done).toMatchObject({ value: { ok: false, error: { code: "extraction_failed", retryable: true } } });
  });

  it("is out of time when a program is", async () => {
    const { converters } = standIns("slow", { pdftoppm: "exec sleep 20" });
    const reader = createLocalPdfImageReader({ converters, timeoutMs: 1000 });
    expect(await reader.open({ file }, (pdf) => pdf.draw(PAGE, 100))).toEqual({
      ok: true,
      value: { ok: false, error: { code: "conversion_timeout", retryable: true, format: "pdf", seconds: 1 } },
    });
  });

  it("fails when no temporary copy can be written", async () => {
    vi.stubEnv("TMPDIR", join(root, "no-such-folder"));
    const reader = createLocalPdfImageReader({ converters: standIns("no-copy").converters });
    expect(await reader.open({ file }, () => Promise.resolve(1))).toEqual(
      failure("its temporary copy could not be written"),
    );
  });

  it("removes the copy when the reading ends, also by a throw", async () => {
    const temporary = join(root, "temporary");
    mkdirSync(temporary);
    vi.stubEnv("TMPDIR", temporary);
    const reader = createLocalPdfImageReader({ converters: standIns("clean").converters });
    const reading = reader.open({ file }, () => {
      throw new Error(`held ${readdirSync(temporary).length}`);
    });
    await expect(reading).rejects.toThrow("held 1");
    expect(readdirSync(temporary)).toEqual([]);
  });

  it.each(["the call is cancelled", "the server shuts down"])(
    "kills the program and fails as aborted when %s",
    async (why) => {
      const slow = slowConverter(join(root, why.replaceAll(" ", "-")), "pdftoppm");
      const [call, shutdown] = [new AbortController(), new AbortController()];
      const converters = { ...standIns("stopped").converters, pdftoppm: slow.bin };
      const reader = createLocalPdfImageReader({ converters, signal: shutdown.signal });
      const done = reader.open({ file, signal: call.signal }, (pdf) => pdf.draw(PAGE, 100));
      const pids = await slow.started();
      (why === "the call is cancelled" ? call : shutdown).abort();
      expect(await done).toMatchObject({ value: { ok: false, error: { code: "conversion_aborted" } } });
      expect(await allGone([pids.converter, pids.worker])).toBe(true);
    },
  );
});
