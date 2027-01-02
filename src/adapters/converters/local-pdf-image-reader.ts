// PdfImageReader adapter (ADR-0004, ADR-0058): the words, the pages and the raster images of a PDF through poppler.
// pdftotext gives the words of a page with their boxes, pdfimages its rasters, pdftoppm draws it or a part of it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { OpenedPdf, PdfImageReader } from "../../app/ports/converters.js";
import { conversionAborted } from "../../domain/book-text/extraction-error.js";
import { parseBboxPage } from "../../domain/figures/band.js";
import type { FigureView } from "../../domain/figures/figure-view.js";
import { err, ok } from "../../domain/kernel/result.js";
import {
  missingProgram,
  pdfFailed,
  POPPLER_UTF8,
  runPoppler,
  withPdfCopy,
  type Read,
  type RunBounds,
} from "./local-pdf.js";
import type { ConverterPaths } from "./local-text-extractor.js";
import { anySignal, type RunLimits } from "./run-converter.js";
import type { TempCopy } from "./temp-copy.js";

/** Where the three poppler programs are, and how long a run of one may take. */
export interface LocalPdfImageReaderOptions {
  converters: Pick<ConverterPaths, "pdftotext" | "pdfimages" | "pdftoppm">;
  /** Per run of a program; default one minute. */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
}

/** The exit code of pdftotext and pdftoppm for a first page past the last one. */
const NO_SUCH_PAGE = 99;
const POINTS_PER_INCH = 72;

type Programs = Record<"pdftotext" | "pdfimages" | "pdftoppm", string>;

/** The paths of the three programs, or the first one that is missing. */
function programs({ pdftotext, pdfimages, pdftoppm }: LocalPdfImageReaderOptions["converters"]): Read<Programs> {
  if (pdftotext === undefined) return err(missingProgram("pdftotext"));
  if (pdfimages === undefined) return err(missingProgram("pdfimages"));
  if (pdftoppm === undefined) return err(missingProgram("pdftoppm"));
  return ok({ pdftotext, pdfimages, pdftoppm });
}

const onePage = (page: number): string[] => ["-f", String(page), "-l", String(page)];

/** pdftoppm's arguments for the size, and for a crop its part of the page. */
function drawArgs(view: Exclude<FigureView, { kind: "raster" }>, longestSide: number): string[] {
  if (view.kind === "page") return ["-scale-to", String(longestSide)];
  const pixelsPerPoint = longestSide / Math.max(view.width, view.bottom - view.top);
  const top = Math.round(view.top * pixelsPerPoint);
  const height = Math.round(view.bottom * pixelsPerPoint) - top;
  // no width: pdftoppm then takes the page's own, which a rotated page states turned
  return ["-r", String(pixelsPerPoint * POINTS_PER_INCH), "-y", String(top), "-H", String(height)];
}

/** What the programs wrote to `file`; `missing` says what it means that they wrote none. */
async function written(file: string, missing: string): Promise<Read<Uint8Array>> {
  const bytes = await readFile(file).catch(() => undefined);
  return bytes === undefined ? pdfFailed(missing) : ok(bytes);
}

/** The PDF of `copy`, read by `bins` within `bounds`. */
function openedPdf({ pdftotext, pdfimages, pdftoppm }: Programs, copy: TempCopy, bounds: RunBounds): OpenedPdf {
  const { dir, input } = copy;

  async function words(page: number) {
    const args = [...POPPLER_UTF8, "-bbox", ...onePage(page), input, "-"];
    const job = { converter: "pdftotext", bin: pdftotext, args, maxStdoutChars: MAX_WORDS_CHARS } as const;
    const html = await runPoppler({ ...job, answer: NO_SUCH_PAGE }, bounds);
    return html.ok ? ok(html.value === undefined ? undefined : (parseBboxPage(html.value) ?? undefined)) : html;
  }

  async function raster(page: number, image: number): Promise<Read<Uint8Array>> {
    const root = join(dir, `raster-${page}`);
    const args = ["-png", ...onePage(page), input, root];
    const done = await runPoppler({ converter: "pdfimages", bin: pdfimages, args }, bounds);
    // pdfimages numbers what it writes from 0, in at least three digits
    return done.ok ? written(`${root}-${String(image).padStart(3, "0")}.png`, "the page has no such image") : done;
  }

  async function draw(view: FigureView, longestSide: number): Promise<Read<Uint8Array | undefined>> {
    if (view.kind === "raster") return raster(view.page, view.image);
    const root = join(dir, "page");
    const args = ["-png", "-singlefile", ...onePage(view.page), ...drawArgs(view, longestSide), input, root];
    const job = { converter: "pdftoppm", bin: pdftoppm, args, answer: NO_SUCH_PAGE } as const;
    const done = await runPoppler(job, bounds);
    if (!done.ok || done.value === undefined) return done.ok ? ok(undefined) : done;
    return written(`${root}.png`, "pdftoppm wrote no image");
  }

  return { words, draw };
}

// a page of a few thousand words takes some hundred kilobytes
const MAX_WORDS_CHARS = 8 * 1024 * 1024;

/** A {@link PdfImageReader} over the local poppler. */
export function createLocalPdfImageReader(options: LocalPdfImageReaderOptions): PdfImageReader {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const poppler = programs(options.converters);
  return {
    missing: () => (poppler.ok ? undefined : poppler.error),
    open: async ({ file, signal: call }, read) => {
      if (!poppler.ok) return poppler;
      const signal = anySignal(options.signal, call);
      // a file may be large: write no copy of it for a call that is over
      if (signal?.aborted) return err(conversionAborted(file.format));
      const bounds = { signal, timeoutMs, limitMs: timeoutMs };
      return withPdfCopy(file.bytes, async (copy) => ok(await read(openedPdf(poppler.value, copy, bounds))));
    },
  };
}
