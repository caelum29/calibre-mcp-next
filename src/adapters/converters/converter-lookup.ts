// ConverterLookup adapter (#111): the converter paths the extractor, the source readers
// and the image adapters already run, as calibre_status reports them. It looks nothing up and starts no process.
import type { ConverterLookup } from "../../app/ports/converters.js";
import type { ConverterStatus, LocalConverter } from "../../domain/diagnosis/converters.js";
import type { ConverterPaths } from "./local-text-extractor.js";

const located = (name: LocalConverter, path: string | undefined): ConverterStatus =>
  path === undefined ? { name, found: false } : { name, found: true, path };

/** A {@link ConverterLookup} over the paths `findConverters` resolved. */
export function createConverterLookup(paths: ConverterPaths): ConverterLookup {
  return {
    converters: () => [
      located("pdftotext", paths.pdftotext),
      located("pdftohtml", paths.pdftohtml),
      located("pdfimages", paths.pdfimages),
      located("pdftoppm", paths.pdftoppm),
      located("sips", paths.sips),
      located("ebook-convert", paths.ebookConvert),
    ],
  };
}
