// What the model reads when the Figures of a Book cannot be listed or shown. The shared texts of a failed conversion send it
// to another Format, which has no Figures, so the ones about the PDF are worded here. Pure.
import { noTextReason } from "../book-text/extract-format.js";
import { describeExtractionError, type ExtractionError } from "../book-text/extraction-error.js";
import type { ContentServerError } from "../content-server/content-server-error.js";
import { cut, oneLine } from "../kernel/one-line.js";
import type { InvalidFigureHandle } from "./named-handles.js";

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

/** What a call wanted of the Figures: each tool says what it cannot do. */
export type FigurePurpose = "list" | "show";

interface PurposeWords {
  /** What can be done from a PDF only. */
  figures: string;
  /** What it does to them. */
  done: string;
  /** What it reads of the PDF. */
  reading: string;
  needs: string;
}

const WORDS: Record<FigurePurpose, PurposeWords> = {
  list: {
    figures: "Figures",
    done: "listed",
    reading: "Reading the Figures of the PDF",
    needs: "Listing the Figures of a PDF",
  },
  show: {
    figures: "Figures and pages",
    done: "shown",
    reading: "Reading the images of the PDF",
    needs: "Showing the Figures and pages of a PDF",
  },
};

/** What the model reads when there is no Format with Figures. */
export function describeNoFigureFormat(error: NoFigureFormat, purpose: FigurePurpose): string {
  const { figures, done } = WORDS[purpose];
  if (error.reason === "format_without_figures") {
    return `${figures} can be ${done} from the PDF of a Book only, not from ${quotedFormat(error.format)}. Leave format out to ${purpose} the ${figures} of its PDF.`;
  }
  const has = error.formats.length === 0 ? "no Format at all" : error.formats.join(", ");
  return `${figures} can be ${done} from a PDF only, and Book ${error.bookId} has ${has}. Tell the user that its ${figures} cannot be ${done}.`;
}

// the argument as the call gave it, which may be anything
const quotedFormat = (format: string): string => cut(oneLine(format), 20).toUpperCase();

/** A scan has no Captions to find a Figure by, and its pages can be shown all the same. */
const NO_TEXT_LAYER: Record<FigurePurpose, string> = {
  list: "so none can be listed. To see a page as it is printed, pass book_id and its number in pages to calibre_get_figures.",
  show: "so none can be shown by label. Pass pages instead of labels: a page of it can be shown as it is printed.",
};

/** What the model reads when the text or the images of the PDF could not be read. */
export function describeUnreadFigures(error: ExtractionError, purpose: FigurePurpose): string {
  const { figures, done, reading, needs } = WORDS[purpose];
  switch (error.code) {
    case "no_text_layer":
      return `The PDF has no text layer: ${noTextReason("pdf")}. Figures are found by their Captions in the text, ${NO_TEXT_LAYER[purpose]}`;
    case "file_encrypted":
      return `The PDF is encrypted or DRM-locked, so its ${figures} cannot be ${done}. Tell the user.`;
    case "file_corrupted":
      return `The PDF looks damaged (${error.detail}), so its ${figures} cannot be ${done}. Ask the user to replace the file in Calibre.`;
    case "extraction_failed":
      if (error.retryable) {
        return `${reading} stopped before it was done (${error.detail}). Try again in a moment.`;
      }
      return `${reading} failed (${error.detail}). Tell the user that they cannot be ${done}.`;
    case "conversion_timeout":
      return `${reading} took longer than ${error.seconds} s. A large Book can take that long; try again in a moment.`;
    case "converter_missing": {
      // without pdftotext a PDF is converted by ebook-convert, but its Figures need pdftotext all the same
      const program = error.converter === "ebook-convert" ? "pdftotext" : error.converter;
      return `${needs} needs ${program}, which is not installed where this server runs. Ask the user to install poppler (brew install poppler) and to restart this server.`;
    }
    case "conversion_aborted":
    case "no_extractable_format":
      return describeExtractionError(error);
  }
}

type UnservedPdf = Extract<ContentServerError, { code: "timeout" | "format_file_missing" }>;

/**
 * What the model reads when the PDF to show did not come from the Content Server; undefined for a server that did
 * not answer, whose shared text fits. The shared texts of these two advise another Format, and only a PDF can be shown.
 */
export function describeUnservedPdf(error: UnservedPdf): string | undefined {
  if (error.code === "timeout") {
    if (!error.stillReceiving) return undefined;
    return "The PDF did not arrive in time from the Content Server: it is large or the connection is slow. Try again with the Figures or pages of one Book; if it happens again, tell the user.";
  }
  return `Calibre lists the PDF of Book ${error.bookId}, but its file is not there, so its Figures and pages cannot be shown. Ask the user to check the Library in Calibre.`;
}

const QUOTED_HANDLE_CHARS = 80;

/** What the model reads when a Handle names no Figure, or no longer the one it was issued for. */
export function describeInvalidFigureHandle({ reason, handle }: InvalidFigureHandle): string {
  const quoted = JSON.stringify(cut(oneLine(handle), QUOTED_HANDLE_CHARS));
  return reason === "changed"
    ? `The Figures of the PDF changed since the handle ${quoted} was issued: the file was replaced or read again. List them again with calibre_list_figures, and pass the new handle.`
    : `${quoted} is not a handle of a Figure. Pass a handle exactly as calibre_list_figures gave it, or name the Figure by book_id and labels.`;
}

/** What the model reads when one call names Figures of two Libraries. */
export const TWO_LIBRARIES_TEXT =
  "The handles name Figures of more than one Library, and a call shows those of one. Make a call for each Library.";

/** What the model reads where no image can be made. */
export const NO_IMAGE_CONVERSION_TEXT =
  "Images are made with sips, a program of macOS, and the computer this server runs on does not have it, so no Figure and no page can be shown. Tell the user. calibre_list_figures still lists the Figures with their Captions, and calibre_read_book reads the text around them.";
