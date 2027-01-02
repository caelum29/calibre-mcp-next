// What the PdfImageReader port promises (#967), stated once and run against the in-memory fake and the poppler
// adapter: the words of a page with their boxes, a page, a part of one and a raster as PNGs of the right size, and a
// value, never a throw, past the last page, without a program or after a cancel.
import { beforeAll, describe, expect, it } from "vitest";
import type { FormatFile, OpenedPdf, PdfImageReader } from "../../src/app/ports/converters.js";
import type { DrawProgram } from "../../src/domain/book-text/extraction-error.js";
import type { FigureView } from "../../src/domain/figures/figure-view.js";
import { buildPdf } from "../fixtures/books/pdf.js";

/** The file both readers read: two A4 pages, and on the second a word and a square raster. */
export const CONTRACT_PDF = { pageCount: 2, rasterSide: 128, word: "Ferries" };

/** The size a PNG's header gives; undefined for any other file. */
export function pngSize(bytes: Uint8Array | undefined): [number, number] | undefined {
  const file = Buffer.from(bytes ?? []);
  return file.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
    ? [file.readUInt32BE(16), file.readUInt32BE(20)]
    : undefined;
}

/** Makes a reader of the contract file on a machine where `missing` is not installed. */
export type MakePdfImageReader = (missing?: DrawProgram) => PdfImageReader;

export function describePdfImageReaderContract(name: string, make: MakePdfImageReader, { skip = false } = {}): void {
  describe.skipIf(skip)(`PdfImageReader contract: ${name}`, () => {
    let file: FormatFile;
    beforeAll(async () => {
      const bytes = await buildPdf({
        pages: [
          { items: [{ text: "An opening page.", at: [60, 60] }] },
          {
            items: [
              { raster: 1, pixels: CONTRACT_PDF.rasterSide, box: [100, 100, 316, 316] },
              { text: CONTRACT_PDF.word, at: [100, 330] },
            ],
          },
        ],
      });
      file = { format: "pdf", bytes };
    });

    const reading = <T>(read: (pdf: OpenedPdf) => Promise<T>) => make().open({ file }, read);
    const sizeOf = async (view: FigureView, longestSide: number) => {
      const drawn = await reading((pdf) => pdf.draw(view, longestSide));
      return drawn.ok && drawn.value.ok ? pngSize(drawn.value.value) : drawn;
    };

    it("gives the words of a page with their boxes, and the size of the page", async () => {
      const read = await reading((pdf) => pdf.words(2));
      const page = read.ok && read.value.ok ? read.value.value : undefined;
      expect([page?.width, page?.height].map((side) => Math.round(side ?? 0))).toEqual([595, 842]);
      expect(page?.words.map(({ text }) => text)).toEqual([CONTRACT_PDF.word]);
    });

    it("draws a page with the longest side it was asked for", async () => {
      expect(await sizeOf({ kind: "page", page: 1 }, 421)).toEqual([298, 421]);
    });

    it("draws a part of a page, over its whole width, with the longest side near the one asked for", async () => {
      const [width = 0, height = 0] = [await sizeOf({ kind: "crop", page: 2, top: 100, bottom: 300, width: 595 }, 1190)]
        .flat()
        .map(Number);
      expect(Math.abs(width - 1190)).toBeLessThanOrEqual(1);
      expect(Math.abs(height - 400)).toBeLessThanOrEqual(1);
    });

    it("gives a raster in its own size", async () => {
      expect(await sizeOf({ kind: "raster", page: 2, image: 0 }, 50)).toEqual([128, 128]);
    });

    it("has no words and no image past the last page", async () => {
      const read = await reading(async (pdf) => [await pdf.words(3), await pdf.draw({ kind: "page", page: 3 }, 100)]);
      expect(read).toEqual({
        ok: true,
        value: [
          { ok: true, value: undefined },
          { ok: true, value: undefined },
        ],
      });
    });

    it("misses nothing when every program is installed", () => {
      expect(make().missing()).toBeUndefined();
    });

    it.each(["pdftotext", "pdfimages", "pdftoppm"] as const)(
      "names %s when it is missing, before a read and in one",
      async (program) => {
        const reader = make(program);
        const error = { code: "converter_missing", retryable: false, format: "pdf", converter: program };
        const read = await reader.open({ file }, () => Promise.resolve("read"));
        expect([reader.missing(), read]).toEqual([error, { ok: false, error }]);
      },
    );

    it("fails as aborted when the call was already cancelled", async () => {
      const read = await make().open({ file, signal: AbortSignal.abort() }, () => Promise.resolve("read"));
      expect(read).toEqual({ ok: false, error: { code: "conversion_aborted", retryable: true, format: "pdf" } });
    });
  });
}
