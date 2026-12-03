// The local converters as calibre_status reports them (ADR-0004, #111): where each one is, or that it
// is missing. Wider than the Book-text `Converter`: pdftohtml makes no Book text, only an Outline source.

/** The local programs that Book text and the Outline are made with. */
export type LocalConverter = "pdftotext" | "pdftohtml" | "ebook-convert";

/** One converter as the server found it at startup. */
export type ConverterStatus =
  | { name: LocalConverter; found: true; path: string }
  | { name: LocalConverter; found: false };
