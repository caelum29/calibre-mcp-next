// The title and authors a file carries itself (#33): an EPUB's OPF `dc:title` and `dc:creator`,
// a PDF's document info as poppler's pdfinfo reports it. Untrusted input, scanned in linear time.
import type { EmbeddedMetadata } from "./file-probe.js";

/** The first `dc:title` and every `dc:creator` of an OPF package document. */
export function parseOpfMetadata(opf: string): EmbeddedMetadata {
  throw new Error(`not implemented: parseOpfMetadata(${opf.length})`);
}

/** The `Title:` and `Author:` lines of a pdfinfo report; authors split on `;` and `&`. */
export function parsePdfInfo(report: string): EmbeddedMetadata {
  throw new Error(`not implemented: parsePdfInfo(${report.length})`);
}
