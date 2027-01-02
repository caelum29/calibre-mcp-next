// FigureSourceReader adapter (ADR-0004, ADR-0058): what the Figures of a PDF are made from, through poppler.
// pdfimages lists the raster images, pdftotext gives the page text when the caller has none, and a second pdftotext
// run gives the geometry of the pages with a bare Figure label. A failure is an ExtractionError.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FigureSourceReader, FigureSourceRequest } from "../../app/ports/converters.js";
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { FigureSources } from "../../domain/figures/book-figures.js";
import { labelOnlyPages, parseBboxLayout, type LayoutPage } from "../../domain/figures/caption-layout.js";
import { scanCaptions } from "../../domain/figures/captions.js";
import { parsePdfImagesList } from "../../domain/figures/inventory.js";
import { err, ok } from "../../domain/kernel/result.js";
import {
  missingProgram,
  pdfFailed,
  POPPLER_UTF8,
  runPoppler,
  withPdfCopy,
  type PopplerJob,
  type Read,
  type RunBounds,
} from "./local-pdf.js";
import type { ConverterPaths } from "./local-text-extractor.js";
import { anySignal, type RunLimits } from "./run-converter.js";
import type { TempCopy } from "./temp-copy.js";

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

const DEFAULT_LIST_CHARS = 8 * 1024 * 1024;

/** One read: its temporary folder and what stops it. */
interface OneRead extends TempCopy, RunBounds {
  /** When the whole read must end, on the clock of `performance.now()`; undefined without such a limit. */
  end: number | undefined;
}

/** Runs one program to its end; its stdout, when the job keeps it. */
async function run(job: PopplerJob, one: OneRead): Promise<Read<string>> {
  const timeoutMs =
    one.end === undefined ? one.timeoutMs : Math.max(1, Math.min(one.timeoutMs, one.end - performance.now()));
  const done = await runPoppler(job, { ...one, timeoutMs });
  // not retryable for a killed program either: what this failure tells the user is that the Figures cannot be listed
  return !done.ok && done.error.code === "extraction_failed" ? pdfFailed(done.error.detail) : done;
}

/** The page text, by the same arguments the TextExtractor gives pdftotext. */
async function readPageText(bin: string, one: OneRead): Promise<Read<string>> {
  const output = join(one.dir, "book.txt");
  const done = await run({ converter: "pdftotext", bin, args: [...POPPLER_UTF8, one.input, output] }, one);
  if (!done.ok) return done;
  const text = await readFile(output, "utf8").catch(() => undefined);
  return text === undefined ? pdfFailed("pdftotext wrote no text") : ok(text);
}

/** pdfimages' list of the whole file. A list cut short would lose Figures without a word, so it fails instead. */
async function readImageList(bin: string, one: OneRead, maxStdoutChars: number): Promise<Read<string>> {
  const args = ["-list", one.input];
  const list = await run({ converter: "pdfimages", bin, args, maxStdoutChars }, one);
  return list.ok && list.value.length >= maxStdoutChars ? pdfFailed("pdfimages listed too many images") : list;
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
  if (pdftotext === undefined) return err(missingProgram("pdftotext"));
  if (pdfimages === undefined) return err(missingProgram("pdfimages"));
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
    const bounds = { timeoutMs, end, limitMs, signal: anySignal(options.signal, signal) };
    return withPdfCopy(file.bytes, (copy) => sourcesOf({ ...copy, ...bounds }, pageText));
  }

  return { missing: () => (poppler.ok ? undefined : poppler.error), read };
}
