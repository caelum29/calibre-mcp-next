// FigureSourceReader adapter (ADR-0004, ADR-0058): what the Figures of a PDF are made from, through poppler.
// pdfimages lists the raster images, pdftotext gives the page text when the caller has none, and a second pdftotext
// run gives the geometry of the pages with a bare Figure label. A failure is an ExtractionError.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FigureSourceReader, FigureSourceRequest } from "../../app/ports/converters.js";
import {
  classifyConverterFailure,
  conversionAborted,
  type FigureProgram,
  type ExtractionError,
} from "../../domain/book-text/extraction-error.js";
import type { FigureSources } from "../../domain/figures/book-figures.js";
import { labelOnlyPages, parseBboxLayout, type LayoutPage } from "../../domain/figures/caption-layout.js";
import { scanCaptions } from "../../domain/figures/captions.js";
import { parsePdfImagesList } from "../../domain/figures/inventory.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import type { ConverterPaths } from "./local-text-extractor.js";
import { anySignal, runConverter, type RunLimits } from "./run-converter.js";

/** Where the two poppler programs are, and how long a run of one may take. */
export interface LocalFigureSourceReaderOptions {
  converters: Pick<ConverterPaths, "pdftotext" | "pdfimages">;
  /** Per run of a program; default one minute. A request can limit its whole read too. */
  timeoutMs?: number;
  /** The most pdfimages may list, in characters; default 8 M, about 90 000 images. */
  maxListChars?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
}

const FORMAT = "pdf";
const TEMP_PREFIX = "calibre-mcp-next-figures-";
const DEFAULT_LIST_CHARS = 8 * 1024 * 1024;
// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
const POPPLER_UTF8 = ["-enc", "UTF-8"];

type Read<T> = Result<T, ExtractionError>;

const missing = (converter: FigureProgram): ExtractionError => ({
  code: "converter_missing",
  retryable: false,
  format: FORMAT,
  converter,
});

const failed = (detail: string): Read<never> =>
  err({ code: "extraction_failed", retryable: false, format: FORMAT, detail });

// a full disk or an unwritable temporary folder must not cost a read of the Book
const NO_COPY = failed("its temporary copy could not be written");

/** One program to run on the temporary copy of the file. */
interface Job {
  converter: FigureProgram;
  bin: string;
  args: string[];
  /** Keeps stdout, up to this many characters. */
  maxStdoutChars?: number;
}

/** One read: its temporary folder and what stops it. */
interface OneRead {
  dir: string;
  input: string;
  signal: AbortSignal | undefined;
  /** The most one run may take. */
  timeoutMs: number;
  /** When the whole read must end, on the clock of `performance.now()`; undefined without such a limit. */
  end: number | undefined;
  /** What an ExtractionError names as the limit it passed. */
  limitMs: number;
}

/** Runs one program to its end; its stdout, when the job keeps it. */
async function run(job: Job, { signal, timeoutMs: perRun, end, limitMs }: OneRead): Promise<Read<string>> {
  const { converter, maxStdoutChars } = job;
  const timeoutMs = end === undefined ? perRun : Math.max(1, Math.min(perRun, end - performance.now()));
  const captureStdout = maxStdoutChars !== undefined;
  const outcome = await runConverter(job.bin, job.args, { timeoutMs, signal, captureStdout, maxStdoutChars });
  if (outcome.kind === "missing") return err(missing(converter));
  if (outcome.kind === "aborted") return err(conversionAborted(FORMAT));
  if (outcome.kind === "timeout") {
    return err({ code: "conversion_timeout", retryable: true, format: FORMAT, seconds: limitMs / 1000 });
  }
  if (outcome.exitCode !== 0) {
    const error = classifyConverterFailure({ ...outcome, converter, format: FORMAT });
    // not retryable for a killed program either: what this failure tells the user is that the Figures cannot be listed
    return error.code === "extraction_failed" ? failed(error.detail) : err(error);
  }
  return ok(outcome.stdout ?? "");
}

/** The page text, by the same arguments the TextExtractor gives pdftotext. */
async function readPageText(bin: string, one: OneRead): Promise<Read<string>> {
  const output = join(one.dir, "book.txt");
  const done = await run({ converter: "pdftotext", bin, args: [...POPPLER_UTF8, one.input, output] }, one);
  if (!done.ok) return done;
  const text = await readFile(output, "utf8").catch(() => undefined);
  return text === undefined ? failed("pdftotext wrote no text") : ok(text);
}

/** pdfimages' list of the whole file. A list cut short would lose Figures without a word, so it fails instead. */
async function readImageList(bin: string, one: OneRead, maxStdoutChars: number): Promise<Read<string>> {
  const args = ["-list", one.input];
  const list = await run({ converter: "pdfimages", bin, args, maxStdoutChars }, one);
  return list.ok && list.value.length >= maxStdoutChars ? failed("pdfimages listed too many images") : list;
}

/**
 * Whether a layout run that failed fails the read. A Figure without its layout only lacks its Caption text. But a read
 * that ran out of its whole time can be made again with more, so its Figures are not kept without their layout.
 */
function costsTheRead({ code }: ExtractionError, { end }: OneRead): boolean {
  return code === "conversion_aborted" || (code === "conversion_timeout" && end !== undefined);
}

/**
 * The geometry of the pages whose Figure label has no text beside it in `pageText`; undefined without such pages, or
 * when poppler cannot give it. One run over the page range: a run per page starts poppler once for each.
 */
async function readLayout(
  bin: string,
  one: OneRead,
  pageText: string,
): Promise<Read<Map<number, LayoutPage> | undefined>> {
  const pages = labelOnlyPages(scanCaptions(pageText));
  const [first, last] = [pages[0], pages.at(-1)];
  if (first === undefined || last === undefined) return ok(undefined);
  const output = join(one.dir, "layout.html");
  const range = ["-f", String(first), "-l", String(last)];
  const args = [...POPPLER_UTF8, "-bbox-layout", ...range, one.input, output];
  const done = await run({ converter: "pdftotext", bin, args }, one);
  if (!done.ok) return costsTheRead(done.error, one) ? done : ok(undefined);
  const html = await readFile(output, "utf8").catch(() => "");
  return ok(parseBboxLayout(html, new Set(pages), first));
}

/** The paths of both programs, or the first one that is missing. */
function programs({ pdftotext, pdfimages }: LocalFigureSourceReaderOptions["converters"]) {
  if (pdftotext === undefined) return err(missing("pdftotext"));
  if (pdfimages === undefined) return err(missing("pdfimages"));
  return ok({ pdftotext, pdfimages });
}

/** A {@link FigureSourceReader} over the local poppler. */
export function createLocalFigureSourceReader(options: LocalFigureSourceReaderOptions): FigureSourceReader {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const poppler = programs(options.converters);

  async function sourcesOf(one: OneRead, givenText: string | undefined): Promise<Read<FigureSources>> {
    if (!poppler.ok) return poppler;
    const { pdftotext, pdfimages } = poppler.value;
    const [pageText, list] = await Promise.all([
      givenText === undefined ? readPageText(pdftotext, one) : ok(givenText),
      readImageList(pdfimages, one, options.maxListChars ?? DEFAULT_LIST_CHARS),
    ]);
    if (!pageText.ok) return pageText;
    if (!list.ok) return list;
    const layout = await readLayout(pdftotext, one, pageText.value);
    if (!layout.ok) return layout;
    return ok({ pageText: pageText.value, rasters: parsePdfImagesList(list.value), layout: layout.value });
  }

  async function read({ file, pageText, signal, totalMs }: FigureSourceRequest): Promise<Read<FigureSources>> {
    if (!poppler.ok) return poppler;
    const end = totalMs === undefined ? undefined : performance.now() + totalMs;
    const limitMs = Math.min(timeoutMs, totalMs ?? timeoutMs);
    const dir = await mkdtemp(join(tmpdir(), TEMP_PREFIX)).catch(() => undefined);
    if (dir === undefined) return NO_COPY;
    try {
      const input = join(dir, "book.pdf");
      const written = await writeFile(input, file.bytes, { mode: 0o600 }).then(
        () => true,
        () => false,
      );
      if (!written) return NO_COPY;
      const one = { dir, input, timeoutMs, end, limitMs, signal: anySignal(options.signal, signal) };
      return await sourcesOf(one, pageText);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return { missing: () => (poppler.ok ? undefined : poppler.error), read };
}
