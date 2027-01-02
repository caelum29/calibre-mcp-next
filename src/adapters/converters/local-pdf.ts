// What the adapters that run poppler on a downloaded PDF share: its temporary copy, and one run of a program, whose
// failure is an ExtractionError.
import {
  classifyConverterFailure,
  type DrawProgram,
  type ExtractionError,
} from "../../domain/book-text/extraction-error.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { runConverter } from "./run-converter.js";
import { stoppedRun, withTempCopy, type TempCopy } from "./temp-copy.js";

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

const NO_COPY = pdfFailed("its temporary copy could not be written");

/** Hands `read` a temporary copy of the PDF and removes its folder after. */
export const withPdfCopy = <T>(bytes: Uint8Array, read: (copy: TempCopy) => Promise<Read<T>>): Promise<Read<T>> =>
  withTempCopy({ bytes, prefix: TEMP_PREFIX, name: "book.pdf" }, NO_COPY, read);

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
  if (outcome.kind !== "exited") return err(stoppedRun(outcome.kind, FORMAT, limitMs));
  if (answer !== undefined && outcome.exitCode === answer) return ok(undefined);
  if (outcome.exitCode !== 0) {
    const error = classifyConverterFailure({ ...outcome, converter, format: FORMAT });
    // not retryable for a killed program either: what this failure tells the user is that no Figure can be had
    return error.code === "extraction_failed" ? pdfFailed(error.detail) : err(error);
  }
  return ok(outcome.stdout ?? "");
}
