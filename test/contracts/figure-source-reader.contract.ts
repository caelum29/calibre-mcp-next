// What the FigureSourceReader port promises (#965), stated once and run against the in-memory fake and the poppler
// adapter: the page text with its page breaks, the caller's own when it gives one, every raster image of the file,
// and a value, never a throw, when a program is missing or the call is cancelled.
import { beforeAll, describe, expect, it } from "vitest";
import type { FigureSourceReader } from "../../src/app/ports/converters.js";
import type { FigureProgram } from "../../src/domain/book-text/extraction-error.js";
import type { RasterImage } from "../../src/domain/figures/inventory.js";
import { buildPdf } from "../fixtures/books/pdf.js";

/** The file both readers read: a page with a raster image and its Caption, then a page with text alone. */
export const CONTRACT_PAGES = ["Figure 1.1. The first ferry.\n\n\f", "The closing page.\n\n\f"];
/** Its one raster image: 128 pixels over 216 points, which is 43 ppi. */
export const CONTRACT_RASTERS: RasterImage[] = [
  { page: 1, num: 0, type: "image", width: 128, height: 128, xPpi: 43, yPpi: 43 },
];

const contractFile = async () => ({
  format: "pdf",
  bytes: await buildPdf({
    pages: [
      {
        items: [
          { raster: 1, pixels: 128, box: [100, 100, 316, 316] },
          { text: "Figure 1.1. The first ferry.", at: [100, 330] },
        ],
      },
      { items: [{ text: "The closing page.", at: [100, 100] }] },
    ],
  }),
});

/** Makes a reader of {@link contractFile} on a machine where `missing` is not installed. */
export type MakeFigureSourceReader = (missing?: FigureProgram) => FigureSourceReader;

export function describeFigureSourceReaderContract(
  name: string,
  make: MakeFigureSourceReader,
  { skip = false } = {},
): void {
  describe.skipIf(skip)(`FigureSourceReader contract: ${name}`, () => {
    let file: Awaited<ReturnType<typeof contractFile>>;
    beforeAll(async () => {
      file = await contractFile();
    });

    it("reads the text of every page and every raster image, and no layout without a bare label", async () => {
      expect(await make().read({ file })).toEqual({
        ok: true,
        value: { pageText: CONTRACT_PAGES.join(""), rasters: CONTRACT_RASTERS, layout: undefined },
      });
    });

    it("keeps the page text the caller has", async () => {
      const read = await make().read({ file, pageText: "Mine.\f" });
      expect(read).toMatchObject({ ok: true, value: { pageText: "Mine.\f", rasters: CONTRACT_RASTERS } });
    });

    it("misses nothing when both programs are installed", () => {
      expect(make().missing()).toBeUndefined();
    });

    it.each(["pdftotext", "pdfimages"] as const)(
      "names %s when it is missing, before and in a read",
      async (program) => {
        const reader = make(program);
        const error = { code: "converter_missing", retryable: false, format: "pdf", converter: program };
        expect([reader.missing(), await reader.read({ file, pageText: "Mine.\f" })]).toEqual([
          error,
          { ok: false, error },
        ]);
      },
    );

    it("fails as aborted when the call was already cancelled", async () => {
      expect(await make().read({ file, signal: AbortSignal.abort() })).toEqual({
        ok: false,
        error: { code: "conversion_aborted", retryable: true, format: "pdf" },
      });
    });
  });
}
