// The local converters as calibre_status reports them (ADR-0004, #111): where each one is, or that it
// is missing. Wider than the Book-text `Converter`: the other programs make no Book text, but an Outline source and
// the list and the images of a PDF's Figures.

import type { ConverterProgram } from "../book-text/extraction-error.js";

/** The local programs that Book text, the Outline and the Figures are made with. */
export type LocalConverter = ConverterProgram | "pdftohtml" | "sips";

/** One converter as the server found it at startup. */
export type ConverterStatus =
  | { name: LocalConverter; found: true; path: string }
  | { name: LocalConverter; found: false };

const POPPLER = "Install poppler (brew install poppler, or the platform's poppler-utils), then restart this server.";

/** What a missing converter costs the user and the fix; the server looks for converters only at startup. */
const MISSING: Record<LocalConverter, string> = {
  pdftotext: `pdftotext is missing: PDFs are converted by ebook-convert instead, when that is installed, without page breaks. ${POPPLER}`,
  pdftohtml: `pdftohtml is missing: PDF bookmarks are not used for the Outline. ${POPPLER}`,
  pdfimages: `pdfimages is missing: the Figures of PDFs cannot be listed. ${POPPLER}`,
  pdftoppm: `pdftoppm is missing: calibre_get_figures cannot show the Figures and pages of PDFs. ${POPPLER}`,
  sips: "sips is missing: it is a program of macOS, so calibre_get_figures shows no images on this system. Listing Figures and reading Books still work.",
  // a TXT in UTF-8 or UTF-16 is decoded by the server, so only another encoding needs it (#869)
  "ebook-convert":
    "ebook-convert is missing: Books in formats other than PDF and TXT cannot be read, and a PDF too when poppler is missing. Install Calibre or add its folder to PATH, then restart this server.",
};

/** One warning per missing converter, in the report's order. */
export const converterWarnings = (converters: ConverterStatus[]): string[] =>
  converters.flatMap((c) => (c.found ? [] : [MISSING[c.name]]));

/** The Converters block of the status text. */
export const renderConverters = (converters: ConverterStatus[]): string[] => [
  "Converters:",
  ...converters.map((c) => `- ${c.name}: ${c.found ? c.path : "missing"}`),
];
