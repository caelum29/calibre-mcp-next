// TextExtractor adapter (ADR-0004): converts a downloaded Format with the converters installed on
// this machine. PDF goes through pdftotext (poppler), which keeps page breaks as `\f`; everything
// else, and a PDF when poppler is missing, through Calibre's ebook-convert. No PyMuPDF.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FormatFile, RawText, TextExtractor } from "../../app/ports/converters.js";
import type { ConverterLabel } from "../../domain/book-text/converter-label.js";
import {
  classifyConverterFailure,
  type Converter,
  type ExtractionError,
} from "../../domain/book-text/extraction-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { findBinary } from "./find-binary.js";
import { eitherSignal, runConverter, type RunLimits } from "./run-converter.js";

/** Absolute paths of the installed converters; undefined when one is not installed. */
export interface ConverterPaths {
  pdftotext?: string | undefined;
  ebookConvert?: string | undefined;
}

/** The converters to run and how long one conversion may take. */
export interface LocalTextExtractorOptions {
  converters: ConverterPaths;
  /** Per conversion; default two minutes. */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
}

/** The converters on PATH or in the usual install directories. */
export function findConverters(env: NodeJS.ProcessEnv, options: { extraDirs?: string[] } = {}): ConverterPaths {
  const find = (name: string) => findBinary(env, name, options.extraDirs);
  return { pdftotext: find("pdftotext"), ebookConvert: find("ebook-convert") };
}

type Extracted = Result<RawText, ExtractionError>;

/** A Format name that is safe as a file extension: no separators, no dots, no spaces. */
const SAFE_FORMAT = /^[a-z0-9]{1,10}$/i;

/** The Format being converted, the temp files of one conversion and the signal that stops it. */
interface Files {
  format: string;
  input: string;
  output: string;
  signal: AbortSignal | undefined;
}

/** One conversion job: the converter's binary, its arguments and how to label its output. */
interface Job {
  converter: Converter;
  bin: string;
  args: string[];
  label: ConverterLabel;
}

/** A {@link TextExtractor} over the converters installed on this machine; it never throws. */
export function createLocalTextExtractor(options: LocalTextExtractorOptions): TextExtractor {
  const { converters } = options;
  const timeoutMs = options.timeoutMs ?? 120_000;

  async function run(job: Job, { format, output, signal }: Files): Promise<Extracted> {
    const outcome = await runConverter(job.bin, job.args, { timeoutMs, signal });
    if (outcome.kind === "missing") {
      return err({ code: "converter_missing", retryable: false, format, converter: job.converter });
    }
    // shutdown (#150) or a cancelled call (#151): nobody reads this, and the use-case caches only successes
    if (outcome.kind === "aborted") return err({ code: "conversion_aborted", retryable: true, format });
    if (outcome.kind === "timeout") {
      return err({ code: "conversion_timeout", retryable: true, format, seconds: timeoutMs / 1000 });
    }
    if (outcome.exitCode !== 0) return err(classifyConverterFailure({ ...outcome, converter: job.converter, format }));
    const text = await readFile(output, "utf8").catch(() => undefined);
    if (text === undefined) {
      return err({ code: "extraction_failed", retryable: false, format, detail: `${job.converter} wrote no text` });
    }
    return ok({ text, converter: job.label });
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

  function convert(files: Files): Promise<Extracted> {
    const { format, input, output } = files;
    if (format === "pdf" && converters.pdftotext) {
      // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
      const args = ["-enc", "UTF-8", input, output];
      return run({ converter: "pdftotext", bin: converters.pdftotext, args, label: "pdftotext" }, files);
    }
    if (converters.ebookConvert) return ebookConvert(converters.ebookConvert, files);
    const converter = format === "pdf" ? "pdftotext" : "ebook-convert";
    return Promise.resolve(err({ code: "converter_missing", retryable: false, format, converter }));
  }

  return {
    async extract(file: FormatFile, callSignal?: AbortSignal) {
      // the Format name comes from the Content Server and becomes a file extension below
      if (!SAFE_FORMAT.test(file.format)) {
        return err({ code: "no_extractable_format", retryable: false, formats: [file.format] });
      }
      const format = file.format.toLowerCase();
      // plain text needs no converter
      if (format === "txt") return ok({ text: new TextDecoder().decode(file.bytes), converter: "raw" });
      const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-"));
      try {
        // the extension tells ebook-convert the input format
        const input = join(dir, `book.${format}`);
        await writeFile(input, file.bytes, { mode: 0o600 });
        const signal = eitherSignal(options.signal, callSignal);
        return await convert({ format, input, output: join(dir, "book.txt"), signal });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
