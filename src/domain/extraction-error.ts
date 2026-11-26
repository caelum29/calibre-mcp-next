// Why no Book text came out of a Format, as a value (ADR-0016). Encrypted and corrupt files are
// told apart (calibre-mcp #642) because their next steps differ: a password or DRM removal versus a
// new copy of the file. Converters report through exit codes and stderr; this reads them.
import type { ErrorCode } from "./error-codes.js";

type Code<C extends ErrorCode> = C;

/** Why a Format gave no Book text; `retryable` says whether calling again can help. */
export type ExtractionError =
  | { code: Code<"no_extractable_format">; retryable: false; formats: string[] }
  /** `reason` is worded for the Format: only a PDF can be a scan. */
  | { code: Code<"no_text_layer">; retryable: false; format: string; reason: string }
  | { code: Code<"file_encrypted">; retryable: false; format: string }
  /** `detail` is the converter's last error line, without file paths. */
  | { code: Code<"file_corrupted">; retryable: false; format: string; detail: string }
  | { code: Code<"extraction_failed">; retryable: false; format: string; detail: string }
  | { code: Code<"conversion_timeout">; retryable: true; format: string; seconds: number }
  | { code: Code<"converter_missing">; retryable: false; format: string; converter: Converter };

/** The local programs that turn a Format into text (ADR-0004). */
export type Converter = "pdftotext" | "ebook-convert";

/** How a converter process ended, when it did not succeed. */
export interface ConverterExit {
  converter: Converter;
  /** The Format being converted, lower case. */
  format: string;
  /** Null when the process was killed by a signal. */
  exitCode: number | null;
  stderr: string;
}

// pdftotext: exit 3 is poppler's "permissions error"; a user password gives this line.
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
  if (converter === "pdftotext") {
    if (exitCode === 3 || PDF_ENCRYPTED.test(stderr)) return { code: "file_encrypted", retryable: false, format };
    // exit 1 is "error opening the PDF": everything else poppler cannot open is a damaged file
    if (exitCode === 1) return { code: "file_corrupted", retryable: false, format, detail: lastLine(exit) };
  } else {
    if (CALIBRE_DRM.test(stderr)) return { code: "file_encrypted", retryable: false, format };
    if (BROKEN_ZIP.test(stderr)) return { code: "file_corrupted", retryable: false, format, detail: lastLine(exit) };
  }
  return { code: "extraction_failed", retryable: false, format, detail: lastLine(exit) };
}

/** What the model reads when a Format gave no Book text: the cause and the next step. Stub for #21. */
export function describeExtractionError(_error: ExtractionError): string {
  return "";
}
