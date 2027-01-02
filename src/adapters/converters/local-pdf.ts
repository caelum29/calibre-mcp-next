// What the adapters that run poppler on a downloaded PDF share: its temporary copy, and one run of a program, whose
// failure is an ExtractionError.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyConverterFailure,
  conversionAborted,
  type DrawProgram,
  type ExtractionError,
} from "../../domain/book-text/extraction-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { runConverter } from "./run-converter.js";

const FORMAT = "pdf";
const TEMP_PREFIX = "calibre-mcp-next-figures-";
// oxlint-disable-next-line unicorn/text-encoding-identifier-case -- poppler's name for the encoding
export const POPPLER_UTF8 = ["-enc", "UTF-8"];

export type Read<T> = Result<T, ExtractionError>;

export const missingProgram = (converter: DrawProgram): ExtractionError => ({
  code: "converter_missing",
  retryable: false,
  format: FORMAT,
  converter,
});

export const pdfFailed = (detail: string): Read<never> =>
  err({ code: "extraction_failed", retryable: false, format: FORMAT, detail });

// a full disk or an unwritable temporary folder must not cost a read of the Book
const NO_COPY = pdfFailed("its temporary copy could not be written");

/** The copy of a PDF that poppler reads, in a folder of its own for what it writes. */
export interface PdfCopy {
  dir: string;
  input: string;
}

/** Hands `read` a temporary copy of the PDF and removes its folder after. */
export async function withPdfCopy<T>(bytes: Uint8Array, read: (copy: PdfCopy) => Promise<Read<T>>): Promise<Read<T>> {
  const dir = await mkdtemp(join(tmpdir(), TEMP_PREFIX)).catch(() => undefined);
  if (dir === undefined) return NO_COPY;
  try {
    const input = join(dir, "book.pdf");
    const written = await writeFile(input, bytes, { mode: 0o600 }).then(
      () => true,
      () => false,
    );
    return written ? await read({ dir, input }) : NO_COPY;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** One program to run on the copy. */
export interface PopplerJob {
  converter: DrawProgram;
  bin: string;
  args: string[];
  /** Keeps stdout, up to this many characters. */
  maxStdoutChars?: number;
  /** An exit code that is an answer of this program, no failure. */
  answer?: number;
}

/** What stops a run. */
export interface RunBounds {
  signal: AbortSignal | undefined;
  timeoutMs: number;
  /** What an ExtractionError names as the limit it passed. */
  limitMs: number;
}

/** Runs one program to its end; its stdout when the job keeps it, undefined when it ended with the job's `answer`. */
export function runPoppler(job: PopplerJob & { answer: number }, bounds: RunBounds): Promise<Read<string | undefined>>;
export function runPoppler(job: PopplerJob, bounds: RunBounds): Promise<Read<string>>;
export async function runPoppler(
  { converter, bin, args, maxStdoutChars, answer }: PopplerJob,
  { signal, timeoutMs, limitMs }: RunBounds,
): Promise<Read<string | undefined>> {
  const captureStdout = maxStdoutChars !== undefined;
  const outcome = await runConverter(bin, args, { timeoutMs, signal, captureStdout, maxStdoutChars });
  if (outcome.kind === "missing") return err(missingProgram(converter));
  if (outcome.kind === "aborted") return err(conversionAborted(FORMAT));
  if (outcome.kind === "timeout") {
    return err({ code: "conversion_timeout", retryable: true, format: FORMAT, seconds: limitMs / 1000 });
  }
  if (answer !== undefined && outcome.exitCode === answer) return ok(undefined);
  if (outcome.exitCode !== 0) return err(classifyConverterFailure({ ...outcome, converter, format: FORMAT }));
  return ok(outcome.stdout ?? "");
}
