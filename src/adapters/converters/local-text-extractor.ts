// TextExtractor adapter (ADR-0004): converts a downloaded Format with the converters installed on
// this machine. PDF goes through pdftotext (poppler), which keeps page breaks as `\f`; everything
// else, and a PDF when poppler is missing, through Calibre's ebook-convert. A TXT in UTF-8 or UTF-16
// is decoded here (#869). No PyMuPDF. Every run of one extraction shares its time limit (ADR-0063); a
// page bound (#233) reads only a PDF's first and last pages.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtractBound, FormatFile, RawText, TextExtractor } from "../../app/ports/converters.js";
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import {
  classifyConverterFailure,
  conversionAborted,
  conversionTimeout,
  type Converter,
  type ExtractionError,
} from "../../domain/book-text/extraction-error.js";
import { boundedPageRanges, pdfPageCount, type PageBound, type PageRange } from "../../domain/book-text/page-bound.js";
import { CONVERSION_MS } from "../../domain/book-text/read-limits.js";
import { txtEncoding } from "../../domain/book-text/txt-encoding.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { createConverterVersions } from "./converter-version.js";
import { findBinary } from "./find-binary.js";
import { anySignal, runConverter, type RunLimits } from "./run-converter.js";

/** Absolute paths of the installed converters; undefined when one is not installed. */
export interface ConverterPaths {
  pdftotext?: string | undefined;
  ebookConvert?: string | undefined;
  /** poppler's page counter; without it a bounded PDF is converted whole. */
  pdfinfo?: string | undefined;
  /** poppler's outline source (the Outline source reader runs it, not the extractor). */
  pdftohtml?: string | undefined;
  /** poppler's list of a PDF's images (the Figure source reader runs it, not the extractor). */
  pdfimages?: string | undefined;
  /** poppler's page renderer (the PDF image reader runs it). */
  pdftoppm?: string | undefined;
  /** macOS's image converter; looked for on macOS only, where another program of this name is not. */
  sips?: string | undefined;
}

/** The converters to run and how long one conversion may take. */
export interface LocalTextExtractorOptions {
  converters: ConverterPaths;
  /** Per conversion, every run of it together; default two minutes. */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
  /** The clock a conversion's budget reads, in ms; `Date.now` by default. Converter timers run apart from it. */
  now?: () => number;
}

/** The converters on PATH or in the usual install directories, on this `platform` unless given. */
export function findConverters(
  env: NodeJS.ProcessEnv,
  options: { extraDirs?: string[]; platform?: NodeJS.Platform } = {},
): ConverterPaths {
  const find = (name: string) => findBinary(env, name, options.extraDirs);
  return {
    pdftotext: find("pdftotext"),
    ebookConvert: find("ebook-convert"),
    pdfinfo: find("pdfinfo"),
    pdftohtml: find("pdftohtml"),
    pdfimages: find("pdfimages"),
    pdftoppm: find("pdftoppm"),
    sips: (options.platform ?? process.platform) === "darwin" ? find("sips") : undefined,
  };
}

type Extracted = Result<RawText, ExtractionError>;

/** A Format name that is safe as a file extension: no separators, no dots, no spaces. */
const SAFE_FORMAT = /^[a-z0-9]{1,10}$/i;

/** How long the next run may take, and the limit a timeout reports. */
interface Budget {
  remainingMs(): number;
  seconds: number;
}

/** The Format being converted, the temp files of one conversion and what stops it. */
interface Files {
  format: string;
  input: string;
  output: string;
  signal: AbortSignal | undefined;
  budget: Budget;
}

/** One conversion job: the converter's binary, its arguments and how to label its output. */
interface Job {
  converter: Converter;
  bin: string;
  args: string[];
  label: ConverterLabel;
}

// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
const POPPLER_UTF8 = ["-enc", "UTF-8"];

const timedOut = (format: string, budget: Budget): Result<never, ExtractionError> =>
  err(conversionTimeout(format, budget.seconds));

async function run(job: Job, { format, output, signal, budget }: Files): Promise<Extracted> {
  const timeoutMs = budget.remainingMs();
  // a spent budget starts no converter at all
  if (timeoutMs <= 0) return timedOut(format, budget);
  const outcome = await runConverter(job.bin, job.args, { timeoutMs, signal });
  if (outcome.kind === "missing") {
    return err({ code: "converter_missing", retryable: false, format, converter: job.converter });
  }
  // shutdown (#150) or a cancelled call (#151): nobody reads this, and the use-case caches only successes
  if (outcome.kind === "aborted") return err(conversionAborted(format));
  if (outcome.kind === "timeout") return timedOut(format, budget);
  if (outcome.exitCode !== 0) return err(classifyConverterFailure({ ...outcome, converter: job.converter, format }));
  const text = await readFile(output, "utf8").catch(() => undefined);
  if (text === undefined) {
    return err({ code: "extraction_failed", retryable: false, format, detail: `${job.converter} wrote no text` });
  }
  return ok({ text, converter: job.label });
}

/** pdftotext over the whole file, or over one page range of it. */
function pdftotext(bin: string, files: Files, range?: PageRange): Promise<Extracted> {
  const pages = range === undefined ? [] : ["-f", String(range[0]), "-l", String(range[1])];
  const args = [...POPPLER_UTF8, ...pages, files.input, files.output];
  return run({ converter: "pdftotext", bin, args, label: "pdftotext" }, files);
}

/** The PDF's page count from pdfinfo, or why the call stops: its budget ran out or it was cancelled. */
type PageCount = Result<number | undefined, ExtractionError>;

/**
 * The PDF's page count from pdfinfo; undefined when it cannot tell, and pdftotext then converts the
 * whole file and still classifies a damaged one. A pdfinfo stopped by the budget or the call ends
 * the extraction: the timer that stopped it may fire before the clock the budget reads (#233).
 */
async function pageCount(pdfinfo: string | undefined, files: Files): Promise<PageCount> {
  if (pdfinfo === undefined) return ok(undefined);
  const { format, budget, signal } = files;
  const limits = { timeoutMs: budget.remainingMs(), signal, captureStdout: true };
  const outcome = await runConverter(pdfinfo, [...POPPLER_UTF8, files.input], limits);
  if (outcome.kind === "timeout") return timedOut(format, budget);
  if (outcome.kind === "aborted") return err(conversionAborted(format));
  return ok(outcome.kind === "exited" && outcome.exitCode === 0 ? pdfPageCount(outcome.stdout ?? "") : undefined);
}

/**
 * ebook-convert to Markdown (headings survive for the Outline), retried once as plain text:
 * Calibre's Markdown writer throws on CSS it cannot parse, which would lose the whole Book for a
 * cosmetic reason. Encrypted and corrupt files are not retried; nothing would change.
 */
async function ebookConvert(bin: string, files: Files): Promise<Extracted> {
  const args = (formatting: string) => [files.input, files.output, `--txt-output-formatting=${formatting}`];
  const as = (formatting: string, label: ConverterLabel): Promise<Extracted> =>
    run({ converter: "ebook-convert", bin, args: args(formatting), label }, files);
  const markdown = await as("markdown", "ebook-convert");
  if (markdown.ok || markdown.error.code !== "extraction_failed") return markdown;
  return as("plain", "ebook-convert:plain");
}

/** pdftotext and pdfinfo, for a bounded PDF. */
interface Poppler {
  pdftotext: string;
  pdfinfo: string | undefined;
}

/** A PDF's first and last pages, front before back, each page ending in pdftotext's `\f` (#233). */
async function boundedPdf(poppler: Poppler, files: Files, bound: PageBound): Promise<Extracted> {
  const count = await pageCount(poppler.pdfinfo, files);
  if (!count.ok) return count;
  const ranges = boundedPageRanges(count.value, bound);
  if (ranges === undefined) return pdftotext(poppler.pdftotext, files);
  const texts: string[] = [];
  for (const [index, range] of ranges.entries()) {
    const part = await pdftotext(poppler.pdftotext, { ...files, output: `${files.output}.${index}` }, range);
    if (!part.ok) return part;
    texts.push(part.value.text);
  }
  return ok({ text: texts.join(""), converter: "pdftotext" });
}

/** A {@link TextExtractor} over the converters installed on this machine; it never throws. */
export function createLocalTextExtractor(options: LocalTextExtractorOptions): TextExtractor {
  const { converters } = options;
  const timeoutMs = options.timeoutMs ?? CONVERSION_MS;
  const now = options.now ?? Date.now;

  /**
   * One limit for every run of a conversion: both runs of ebook-convert, the page ranges of a bounded PDF. Without
   * a bound it starts with the first run, which so has the whole of it; a bound's starts with the call.
   */
  function budgetOf(bound: ExtractBound | undefined): Budget {
    const limitMs = bound?.timeoutMs ?? timeoutMs;
    let deadline = bound === undefined ? undefined : now() + limitMs;
    const remainingMs = () => {
      if (deadline !== undefined) return Math.max(0, deadline - now());
      deadline = now() + limitMs;
      return limitMs;
    };
    return { remainingMs, seconds: limitMs / 1000 };
  }

  const versionOf = createConverterVersions({ timeoutMs, signal: options.signal });

  /**
   * Adds the binary's version to a text that becomes a Book text: never to a bounded part, and never
   * after a failed run. The call waits for it only within what the conversion left of its limit.
   */
  async function versioned(
    { converter, bin }: Pick<Job, "converter" | "bin">,
    { signal, budget }: Files,
    run: () => Promise<Extracted>,
  ): Promise<Extracted> {
    const extracted = await run();
    if (!extracted.ok) return extracted;
    const converterVersion = await versionOf(converter, bin, { ms: budget.remainingMs(), signal });
    return converterVersion === undefined ? extracted : ok({ ...extracted.value, converterVersion });
  }

  function convert(files: Files, bound: ExtractBound | undefined): Promise<Extracted> {
    const { format } = files;
    if (format === "pdf" && converters.pdftotext) {
      const poppler = { pdftotext: converters.pdftotext, pdfinfo: converters.pdfinfo };
      if (bound?.pages !== undefined) return boundedPdf(poppler, files, bound.pages);
      const job = { converter: "pdftotext", bin: poppler.pdftotext } as const;
      return versioned(job, files, () => pdftotext(job.bin, files));
    }
    const calibre = converters.ebookConvert;
    if (calibre) {
      const whole = () => ebookConvert(calibre, files);
      return bound?.pages === undefined
        ? versioned({ converter: "ebook-convert", bin: calibre }, files, whole)
        : whole();
    }
    const converter = format === "pdf" ? "pdftotext" : "ebook-convert";
    return Promise.resolve(err({ code: "converter_missing", retryable: false, format, converter }));
  }

  return {
    async extract(file: FormatFile, callSignal?: AbortSignal, bound?: ExtractBound) {
      // the Format name comes from the Content Server and becomes a file extension below
      if (!SAFE_FORMAT.test(file.format)) {
        return err({ code: "no_extractable_format", retryable: false, formats: [file.format] });
      }
      const format = file.format.toLowerCase();
      // UTF-8 and UTF-16 plain text need no converter; ebook-convert detects any other encoding
      if (format === "txt") {
        const encoding = txtEncoding(file.bytes);
        if (encoding !== "needs-converter") {
          return ok({ text: new TextDecoder(encoding).decode(file.bytes), converter: "raw" });
        }
      }
      const budget = budgetOf(bound);
      const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-"));
      try {
        // the extension tells ebook-convert the input format
        const input = join(dir, format === "txt" ? "source.txt" : `book.${format}`); // book.txt is the output
        await writeFile(input, file.bytes, { mode: 0o600 });
        const signal = anySignal(options.signal, callSignal);
        return await convert({ format, input, output: join(dir, "book.txt"), signal, budget }, bound);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
