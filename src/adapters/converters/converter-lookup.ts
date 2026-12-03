// ConverterLookup adapter (#111): the converter paths the extractor and the Outline source reader
// already run, as calibre_status reports them. It looks nothing up and starts no process.
import type { ConverterLookup } from "../../app/ports/converters.js";
import type { ConverterPaths } from "./local-text-extractor.js";

/** A {@link ConverterLookup} over the paths `findConverters` resolved. */
export function createConverterLookup(paths: ConverterPaths): ConverterLookup {
  return {
    converters: () => {
      throw new Error(`not implemented: ${Object.keys(paths).join(", ")}`);
    },
  };
}
