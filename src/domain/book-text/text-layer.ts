// Whether a converter's raw output is a text layer worth reading, or a scan's leftovers (#307).
// Pure policy: the Book text use-case and the ISBN eval ask it before they use the text.

/**
 * Non-white-space characters below which a PDF's text is a scan's leftovers (a cover title, a
 * watermark): the scans in #236's eval had 110 and 130, a real page of text has well over 200.
 */
const MIN_PDF_TEXT_CHARACTERS = 200;

/**
 * True when the raw text of `format` holds text to read; false gives `no_text_layer`. Only a PDF
 * has a minimum: it is the Format a scan comes in, and a short EPUB or TXT is a short book.
 */
export function hasTextLayer(format: string, text: string): boolean {
  const characters = text.replaceAll(/\s/gu, "").length;
  return format === "pdf" ? characters >= MIN_PDF_TEXT_CHARACTERS : characters > 0;
}
