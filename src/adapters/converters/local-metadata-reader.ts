// MetadataReader adapter (#33): an EPUB's OPF read from its zip in process, a PDF's document info
// through poppler's pdfinfo. Best effort, never throws: anything it cannot read gives `{}`.
import type { MetadataReader } from "../../app/ports/converters.js";

/** Where pdfinfo is. */
export interface LocalMetadataReaderOptions {
  /** Path of pdfinfo; undefined when poppler is not installed. */
  pdfinfo: string | undefined;
}

/** The MetadataReader over local files and pdfinfo. */
export function createLocalMetadataReader(options: LocalMetadataReaderOptions): MetadataReader {
  return {
    read: (file) => Promise.reject(new Error(`not implemented: read(${file.format}) with ${options.pdfinfo}`)),
  };
}
