// In-memory FigureSourceReader for use-case tests (ADR-0014): the raster images and page geometry a test sets, and
// as page text the caller's, else the one a test sets, else the file's bytes as UTF-8, which is how FakeTextExtractor "converts" a file. It
// records every read, and can fail the next one or have a program missing.
import type { FigureSourceReader, FigureSourceRequest } from "../../src/app/ports/converters.js";
import {
  conversionAborted,
  type ConverterProgram,
  type ExtractionError,
} from "../../src/domain/book-text/extraction-error.js";
import type { FigureSources } from "../../src/domain/figures/book-figures.js";
import { err, ok } from "../../src/domain/kernel/result.js";

/** The programs a read needs. */
export type FigureProgram = Exclude<ConverterProgram, "ebook-convert">;

export class FakeFigureSourceReader implements FigureSourceReader {
  /** Every `read` call, in order. */
  readonly reads: FigureSourceRequest[] = [];
  readonly #sources: Omit<FigureSources, "pageText"> & Partial<FigureSources>;
  #missing: FigureProgram | undefined;
  #nextFailure: ExtractionError | undefined;

  constructor(sources: Partial<FigureSources> = {}) {
    this.#sources = { rasters: [], ...sources };
  }

  /** From now on `program` is not installed; undefined installs it. */
  uninstall(program: FigureProgram | undefined): void {
    this.#missing = program;
  }

  /** The next read fails with `error`; the reads after it answer as usual. */
  failNextWith(error: ExtractionError): void {
    this.#nextFailure = error;
  }

  missing(): ExtractionError | undefined {
    return this.#missing && { code: "converter_missing", retryable: false, format: "pdf", converter: this.#missing };
  }

  read(request: FigureSourceRequest) {
    this.reads.push(request);
    const failure =
      this.missing() ?? (request.signal?.aborted ? conversionAborted(request.file.format) : this.#nextFailure);
    this.#nextFailure = undefined;
    if (failure) return Promise.resolve(err(failure));
    const sources = structuredClone(this.#sources);
    const pageText = request.pageText ?? sources.pageText ?? new TextDecoder().decode(request.file.bytes);
    return Promise.resolve(ok({ ...sources, pageText }));
  }
}
