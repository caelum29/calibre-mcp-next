// In-memory PdfImageReader for use-case tests (ADR-0014): the words a test sets per page of an A4 PDF of `pageCount`
// pages. An image is the header of a PNG of the right size, which is all FakeImageConverter reads. It records what was
// opened and drawn, and can fail the next drawing or have a program missing.
import type { FormatFile, OpenedPdf, PdfImageReader } from "../../src/app/ports/converters.js";
import {
  conversionAborted,
  type DrawProgram,
  type ExtractionError,
} from "../../src/domain/book-text/extraction-error.js";
import type { BboxPage, BboxWord } from "../../src/domain/figures/band.js";
import type { FigureView } from "../../src/domain/figures/figure-view.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";

const A4 = { width: 595, height: 842 };

/** What the fake holds of its one PDF. */
export interface FakePdf {
  pageCount?: number;
  /** The words of a page, by its number. */
  words?: Record<number, BboxWord[]>;
  /** The pixels of every raster, squared. */
  rasterSide?: number;
}

/** The first 24 bytes of a PNG: its signature and its size. */
export function pngHeader(width: number, height: number): Uint8Array {
  const header = Buffer.from("89504e470d0a1a0a0000000d494844520000000000000000", "hex");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return new Uint8Array(header);
}

export class FakePdfImageReader implements PdfImageReader {
  /** Every file opened, in order. */
  readonly opened: FormatFile[] = [];
  /** Every `draw` call, in order. */
  readonly drawn: { view: FigureView; longestSide: number }[] = [];
  readonly #pdf: Required<FakePdf>;
  #missing: DrawProgram | undefined;
  #failures: ExtractionError[] = [];

  constructor({ pageCount = 10, words = {}, rasterSide = 300 }: FakePdf = {}) {
    this.#pdf = { pageCount, words, rasterSide };
  }

  /** From now on `program` is not installed. */
  uninstall(program: DrawProgram): void {
    this.#missing = program;
  }

  /** The next drawings fail with `errors`, one each; the ones after them succeed. */
  failNextWith(...errors: ExtractionError[]): void {
    this.#failures = errors;
  }

  missing(): ExtractionError | undefined {
    return this.#missing && { code: "converter_missing", retryable: false, format: "pdf", converter: this.#missing };
  }

  async open<T>(
    { file, signal }: { file: FormatFile; signal?: AbortSignal | undefined },
    read: (pdf: OpenedPdf) => Promise<T>,
  ): Promise<Result<T, ExtractionError>> {
    const missing = this.missing();
    if (missing) return err(missing);
    if (signal?.aborted) return err(conversionAborted("pdf"));
    this.opened.push(file);
    return ok(
      await read({
        words: (page) => Promise.resolve(ok(this.#wordsOf(page))),
        draw: (view, longestSide) => Promise.resolve(this.#draw(view, longestSide)),
      }),
    );
  }

  #wordsOf(page: number): BboxPage | undefined {
    return page <= this.#pdf.pageCount ? { ...A4, words: this.#pdf.words[page] ?? [] } : undefined;
  }

  #draw(view: FigureView, longestSide: number): Result<Uint8Array | undefined, ExtractionError> {
    this.drawn.push({ view, longestSide });
    const failure = this.#failures.shift();
    if (failure) return err(failure);
    if (view.page > this.#pdf.pageCount) return ok(undefined);
    if (view.kind === "raster") return ok(pngHeader(this.#pdf.rasterSide, this.#pdf.rasterSide));
    const [width, height] = view.kind === "page" ? [A4.width, A4.height] : [view.width, view.bottom - view.top];
    const scale = longestSide / Math.max(width, height);
    return ok(pngHeader(Math.round(width * scale), Math.round(height * scale)));
  }
}
