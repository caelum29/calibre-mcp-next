// Which Format of a Book to extract text from, and why none was chosen or it gave no text layer. Pure policy:
// the Book text use-case picks the Format here, before any download.
import type { ExtractionError } from "./extraction-error.js";

/**
 * Extractable formats in preference order (best text structure first).
 * Markdown ranks above PDF: it round-trips through ebook-convert with headings intact,
 * which the chunker leans on, while a PDF of the same book loses that structure (calibre-mcp #12).
 */
const FORMAT_PREFERENCE = [
  "epub",
  "md",
  "markdown",
  "pdf",
  "txt",
  "txtz",
  "text",
  "azw3",
  "mobi",
  "docx",
  "odt",
  "htmlz",
  "fb2",
  "rtf",
];

/** Plain-text-family formats — an empty extraction means an empty file, not a broken one. */
const TEXT_FAMILY = new Set(["md", "markdown", "txt", "txtz", "text"]);

/** The Book lacks the Format that was asked for: no other is read in its place (#867). */
export interface AskedFormatNotFound {
  code: "format_not_found";
  bookId: number;
  /** The Format as asked. */
  format: string;
  /** The Book's Formats. */
  formats: string[];
}

/** What the model reads when the Format it asked for is not the Book's. */
export function describeAskedFormatNotFound({ bookId, format, formats }: AskedFormatNotFound): string {
  const missing = `Book ${bookId} has no ${format.toUpperCase()} Format`;
  if (formats.length === 0) return `${missing}; it has no Format at all, so there is no Book text to read.`;
  return `${missing}; it has ${formats.join(", ")}. Pass one of them as format, or omit format.`;
}

/** The Format a call names, lower case; a blank one names none. */
const namedFormat = (asked: string | undefined): string | undefined =>
  asked?.trim() ? asked.toLowerCase() : undefined;

/**
 * Pick a format to extract: the `asked` one or none, since offsets of one Format point elsewhere in
 * another (#867); without one, the first preferred present.
 */
export function chooseExtractFormat(formats: string[], asked?: string): string | undefined {
  const have = new Set(formats.map((f) => f.toLowerCase()));
  const named = namedFormat(asked);
  if (named !== undefined) return have.has(named) ? named : undefined;
  return FORMAT_PREFERENCE.find((f) => have.has(f));
}

/** Why {@link chooseExtractFormat} chose none: the asked Format is not the Book's, or no Format has a text. */
export function whyNoFormat(
  { bookId, formats }: { bookId: number; formats: string[] },
  asked: string | undefined,
): AskedFormatNotFound | Extract<ExtractionError, { code: "no_extractable_format" }> {
  const named = namedFormat(asked);
  if (asked !== undefined && named !== undefined && !formats.some((f) => f.toLowerCase() === named)) {
    return { code: "format_not_found", bookId, format: asked, formats };
  }
  return { code: "no_extractable_format", retryable: false, formats };
}

/**
 * Why a format yielded no text layer (#307), worded for the format actually extracted
 * (calibre-mcp #100): a scanned-page diagnosis is only honest for PDFs — an empty EPUB/AZW3 is a
 * DRM/structure problem, and naming "PDF" there sent triage down the wrong path.
 */
export function noTextReason(format: string): string {
  const fmt = format.toLowerCase();
  if (fmt === "pdf") return "likely a scanned/image PDF (Calibre has no OCR)";
  if (TEXT_FAMILY.has(fmt)) return `the ${format.toUpperCase()} file is empty or holds no readable text`;
  return `the ${format.toUpperCase()} has no extractable text layer (image-only pages, or DRM/structure the converter can't read)`;
}
