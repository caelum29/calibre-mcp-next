// FigureSourceReader adapter (ADR-0058): a PDF's page text, raster images and label page geometry through poppler.
import type { FigureSourceReader } from "../../app/ports/converters.js";
import type { ConverterPaths } from "./local-text-extractor.js";
import type { RunLimits } from "./run-converter.js";

/** Where the two poppler programs are, and how long one read may take. */
export interface LocalFigureSourceReaderOptions {
  converters: Pick<ConverterPaths, "pdftotext" | "pdfimages">;
  /** Per read, all its runs together; default two minutes. */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
}

/** A {@link FigureSourceReader} over the local poppler. */
export function createLocalFigureSourceReader(options: LocalFigureSourceReaderOptions): FigureSourceReader {
  return {
    missing: () => undefined,
    read: () => Promise.reject(new Error(`not implemented over ${Object.keys(options.converters).join(", ")}`)),
  };
}
