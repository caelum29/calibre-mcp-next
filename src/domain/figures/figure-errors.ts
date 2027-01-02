// What the model reads when the Figures of a Book cannot be listed. The shared texts of a failed conversion send it
// to another Format, which has no Figures to list, so the ones about the PDF are worded here. Pure.
import { noTextReason } from "../book-text/extract-format.js";
import { describeExtractionError, type ExtractionError } from "../book-text/extraction-error.js";
import { cut, oneLine } from "../kernel/one-line.js";

/** No Figures to list: the Format asked for never has any, or the Book lacks the one that has. */
export type NoFigureFormat =
  | { code: "format_not_found"; reason: "format_without_figures"; format: string }
  | { code: "format_not_found"; reason: "book_without_pdf"; bookId: number; formats: string[] };

export const noFiguresIn = (format: string): NoFigureFormat => ({
  code: "format_not_found",
  reason: "format_without_figures",
  format,
});

/** That the Book lacks the PDF, whatever Formats it has. */
export const bookWithoutPdf = ({ bookId, formats }: { bookId: number; formats: string[] }): NoFigureFormat => ({
  code: "format_not_found",
  reason: "book_without_pdf",
  bookId,
  formats,
});

/** What the model reads when there is no Format with Figures to list. */
export function describeNoFigureFormat(error: NoFigureFormat): string {
  if (error.reason === "format_without_figures") {
    return `Figures can be listed from the PDF of a Book only, not from ${quotedFormat(error.format)}. Leave format out to list the Figures of its PDF.`;
  }
  const has = error.formats.length === 0 ? "no Format at all" : error.formats.join(", ");
  return `Figures can be listed from a PDF only, and Book ${error.bookId} has ${has}. Tell the user that its Figures cannot be listed.`;
}

// the argument as the call gave it, which may be anything
const quotedFormat = (format: string): string => cut(oneLine(format), 20).toUpperCase();

/** What the model reads when the text or the images of the PDF could not be read. */
export function describeUnreadFigures(error: ExtractionError): string {
  switch (error.code) {
    case "no_text_layer":
      return `The PDF has no text layer: ${noTextReason("pdf")}. Figures are found by their Captions in the text, so none can be listed.`;
    case "file_encrypted":
      return "The PDF is encrypted or DRM-locked, so its Figures cannot be listed. Tell the user.";
    case "file_corrupted":
      return `The PDF looks damaged (${error.detail}), so its Figures cannot be listed. Ask the user to replace the file in Calibre.`;
    case "extraction_failed":
      return `Reading the Figures of the PDF failed (${error.detail}). Tell the user that they cannot be listed.`;
    case "conversion_timeout":
      return `Reading the Figures of the PDF took longer than ${error.seconds} s. A large Book can take that long; try again in a moment.`;
    case "converter_missing": {
      // without pdftotext a PDF is converted by ebook-convert, but its Figures need pdftotext all the same
      const program = error.converter === "ebook-convert" ? "pdftotext" : error.converter;
      return `Listing the Figures of a PDF needs ${program}, which is not installed where this server runs. Ask the user to install poppler (brew install poppler) and to restart this server.`;
    }
    case "conversion_aborted":
    case "no_extractable_format":
      return describeExtractionError(error);
  }
}
