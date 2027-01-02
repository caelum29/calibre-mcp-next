// Why no Book text came out of a Format, as a value (ADR-0016). Encrypted and corrupt files are
// told apart (calibre-mcp #642) because their next steps differ: a password or DRM removal versus a
// new copy of the file. Converters report through exit codes and stderr; this reads them.
import type { ErrorCode } from "../kernel/error-codes.js";

type Code<C extends ErrorCode> = C;

/** Why a Format gave no Book text; `retryable` says whether calling again can help. */
export type ExtractionError =
  | { code: Code<"no_extractable_format">; retryable: false; formats: string[] }
  /** `reason` is worded for the Format: only a PDF can be a scan. */
  | { code: Code<"no_text_layer">; retryable: false; format: string; reason: string }
  | { code: Code<"file_encrypted">; retryable: false; format: string }
  /** `detail` is the converter's last error line, without file paths. */
  | { code: Code<"file_corrupted">; retryable: false; format: string; detail: string }
  /**
   * `retryable`: the converter was killed or did not start, which this computer may have caused. One that ran to its
   * end would fail the same way again.
   */
  | { code: Code<"extraction_failed">; retryable: boolean; format: string; detail: string }
  | { code: Code<"conversion_timeout">; retryable: true; format: string; seconds: number }
  | { code: Code<"conversion_aborted">; retryable: true; format: string }
  | { code: Code<"converter_missing">; retryable: false; format: string; converter: ConverterProgram };

/** A converter run stopped by its signal: the call was cancelled or the server is shutting down (#151). */
export type ConversionAborted = Extract<ExtractionError, { code: "conversion_aborted" }>;

/** A run that used up the time it was given. */
export type ConversionTimeout = Extract<ExtractionError, { code: "conversion_timeout" }>;

/** The {@link ConversionTimeout} of a run on this Format that was given `seconds`. */
export const conversionTimeout = (format: string, seconds: number): ConversionTimeout => ({
  code: "conversion_timeout",
  retryable: true,
  format,
  seconds,
});

/** The {@link ConversionAborted} of a run on this Format; the one place that builds it. */
export const conversionAborted = (format: string): ConversionAborted => ({
  code: "conversion_aborted",
  retryable: true,
  format,
});

/** The local programs that turn a Format into text (ADR-0004). */
export type Converter = "pdftotext" | "ebook-convert";

/** The programs a read of a Format can miss: the converters, and those that read and draw the images of a PDF. */
export type ConverterProgram = Converter | "pdfimages" | "pdftoppm";

/** The poppler programs the image of a Figure or a page is drawn with. */
export type DrawProgram = Exclude<ConverterProgram, "ebook-convert">;

/** The ones the Figures of a PDF are read with. */
export type FigureProgram = Exclude<DrawProgram, "pdftoppm">;

/** How a converter process ended, when it did not succeed. */
export interface ConverterExit {
  converter: ConverterProgram;
  /** The Format being converted, lower case. */
  format: string;
  /** Null when the process was killed by a signal, or never started. */
  exitCode: number | null;
  stderr: string;
}

// Both pdftotext and pdftoppm: exit 3 is its "permissions error"; a user password gives this line.
const PDF_ENCRYPTED = /Incorrect password/i;
// ebook-convert raises calibre.ebooks.DRMError for a DRM-locked book.
const CALIBRE_DRM = /DRMError/;
// Calibre's own unzip and Python's zipfile, for a cut-short or non-zip EPUB/DOCX/…
const BROKEN_ZIP = /Not a ZIP file|Invalid ZIP file|BadZipFile|not a zip file/i;
// An absolute path up to its last separator: temp directories mean nothing to the reader.
const PATH_PREFIX = /(?:[A-Za-z]:)?[\\/](?:[^\s\\/:'"]+[\\/])+/g;

/** The last non-empty stderr line without directory paths, or the exit code when there is none. */
function lastLine({ converter, exitCode, stderr }: ConverterExit): string {
  const line = stderr
    .split("\n")
    .map((l) => l.trim())
    .findLast((l) => l !== "");
  if (line === undefined) return `${converter} exited with code ${exitCode ?? "none (killed)"}`;
  return line.replaceAll(PATH_PREFIX, "").slice(0, 200);
}

/** The {@link ExtractionError} a failed converter run means. */
export function classifyConverterFailure(exit: ConverterExit): ExtractionError {
  const { converter, format, exitCode, stderr } = exit;
  if (converter === "pdftotext" || converter === "pdftoppm") {
    if (exitCode === 3 || PDF_ENCRYPTED.test(stderr)) return { code: "file_encrypted", retryable: false, format };
    // exit 1 is "error opening the PDF": everything else poppler cannot open is a damaged file
    if (exitCode === 1) return { code: "file_corrupted", retryable: false, format, detail: lastLine(exit) };
  } else {
    if (CALIBRE_DRM.test(stderr)) return { code: "file_encrypted", retryable: false, format };
    if (BROKEN_ZIP.test(stderr)) return { code: "file_corrupted", retryable: false, format, detail: lastLine(exit) };
  }
  return { code: "extraction_failed", retryable: exitCode === null, format, detail: lastLine(exit) };
}

/** Every ExtractionError code, so a union of errors can tell these apart in one place. */
const EXTRACTION_CODES: Record<ExtractionError["code"], true> = {
  no_extractable_format: true,
  no_text_layer: true,
  file_encrypted: true,
  file_corrupted: true,
  extraction_failed: true,
  conversion_timeout: true,
  conversion_aborted: true,
  converter_missing: true,
};

/** True for an error that says why a Format gave no Book text. */
export function isExtractionError<E extends { code: string }>(error: E | ExtractionError): error is ExtractionError {
  return Object.hasOwn(EXTRACTION_CODES, error.code);
}

const OTHER_FORMAT = "Try another Format of the Book with format (calibre_get_book lists them).";

/** What the model reads when a Format gave no Book text: the cause and the next step. */
export function describeExtractionError(error: ExtractionError): string {
  if (error.code === "no_extractable_format") {
    const has = error.formats.length > 0 ? error.formats.join(", ") : "none";
    return `This Book has no Format with text to read (it has: ${has}). Spreadsheets, archives and images have no Book text.`;
  }
  const format = error.format.toUpperCase();
  switch (error.code) {
    case "no_text_layer":
      return `The ${format} has no text layer: ${error.reason} ${OTHER_FORMAT}`;
    case "file_encrypted":
      return `The ${format} file is encrypted or DRM-locked, so its text cannot be read. ${OTHER_FORMAT}`;
    case "file_corrupted":
      return `The ${format} file looks damaged (${error.detail}). ${OTHER_FORMAT} Or replace the file in Calibre.`;
    case "extraction_failed":
      if (error.retryable) {
        return `Converting the ${format} file to text stopped before it was done (${error.detail}). Try again in a moment. If it stops again: ${OTHER_FORMAT}`;
      }
      return `Converting the ${format} file to text failed (${error.detail}). ${OTHER_FORMAT}`;
    case "conversion_timeout":
      return `Converting the ${format} file to text took longer than ${error.seconds} s. A large Book can take that long; try again in a moment, or try another Format.`;
    case "conversion_aborted":
      return `Converting the ${format} file to text was stopped: the call was cancelled or the server is shutting down. Try again, once the server is back if it was shutting down.`;
    case "converter_missing":
      return describeMissing(error.converter, format);
  }
}

function describeMissing(converter: ConverterProgram, format: string): string {
  switch (converter) {
    case "pdftotext":
      return `Reading a ${format} needs pdftotext, which is not installed where this server runs. Ask the user to install poppler (brew install poppler), or try another Format.`;
    case "pdfimages":
      return `Listing the Figures of a ${format} needs pdfimages, which is not installed where this server runs. Ask the user to install poppler (brew install poppler). The text of the Book can still be read.`;
    case "pdftoppm":
      return `Showing a page of a ${format} needs pdftoppm, which is not installed where this server runs. Ask the user to install poppler (brew install poppler). The text of the Book can still be read.`;
    case "ebook-convert":
      return `Reading a ${format} needs ebook-convert, which comes with Calibre and is not on this server's PATH. Ask the user to install Calibre or add its folder to PATH, or try another Format.`;
  }
}
