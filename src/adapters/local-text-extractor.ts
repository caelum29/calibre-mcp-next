// TextExtractor adapter (ADR-0004): converts a downloaded Format with the converters installed on
// this machine. PDF goes through pdftotext (poppler), which keeps page breaks as `\f`; everything
// else, and a PDF when poppler is missing, through Calibre's ebook-convert. No PyMuPDF.
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { FormatFile, RawText, TextExtractor } from "../app/ports.js";
import { classifyConverterFailure, type Converter, type ExtractionError } from "../domain/extraction-error.js";
import { err, ok, type Result } from "../domain/result.js";
import { runConverter } from "./run-converter.js";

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
}

// An MCP client often starts the server with a short PATH that leaves out Homebrew and Calibre.app.
const EXTRA_DIRS =
  process.platform === "win32"
    ? [String.raw`C:\Program Files\Calibre2`]
    : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/Applications/calibre.app/Contents/MacOS"];

/** The converters on PATH or in the usual install directories. */
export function findConverters(env: NodeJS.ProcessEnv, options: { extraDirs?: string[] } = {}): ConverterPaths {
  const dirs = [...(env["PATH"] ?? "").split(delimiter).filter((d) => d !== ""), ...(options.extraDirs ?? EXTRA_DIRS)];
  const exe = process.platform === "win32" ? ".exe" : "";
  const find = (name: string) => dirs.map((dir) => join(dir, name + exe)).find((path) => existsSync(path));
  return { pdftotext: find("pdftotext"), ebookConvert: find("ebook-convert") };
}

type Extracted = Result<RawText, ExtractionError>;

/** A Format name that is safe as a file extension: no separators, no dots, no spaces. */
const SAFE_FORMAT = /^[a-z0-9]{1,10}$/i;

/** The Format being converted and the temp files of one conversion. */
interface Files {
  format: string;
  input: string;
  output: string;
}

/** One conversion job: the converter's binary, its arguments and how to label its output. */
interface Job {
  converter: Converter;
  bin: string;
  args: string[];
  label: string;
}

/** A {@link TextExtractor} over the converters installed on this machine; it never throws. */
export function createLocalTextExtractor(options: LocalTextExtractorOptions): TextExtractor {
  const { converters } = options;
  const timeoutMs = options.timeoutMs ?? 120_000;

  async function run(job: Job, { format, output }: Files): Promise<Extracted> {
    const outcome = await runConverter(job.bin, job.args, timeoutMs);
    if (outcome.kind === "missing") {
      return err({ code: "converter_missing", retryable: false, format, converter: job.converter });
    }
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
    const as = (formatting: string, label: string): Promise<Extracted> =>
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
    async extract(file: FormatFile) {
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
        return await convert({ format, input, output: join(dir, "book.txt") });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
