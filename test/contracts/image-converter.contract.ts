// What the ImageConverter port promises (#967, ADR-0058), stated once and run against the in-memory fake and the
// adapter over macOS's sips: an image within the longest side, never larger than it was, with its own size in the
// answer, and a value, never a throw, off macOS, for a file that is no image or after a cancel.
import { describe, expect, it } from "vitest";
import type { ImageConverter } from "../../src/app/ports/converters.js";

/** Makes a converter on a machine that is a Mac, or is not. */
export type MakeImageConverter = (machine: { macOs: boolean }) => ImageConverter;

/** `png` makes a PNG of this size, with the detail the converter under test needs. */
export function describeImageConverterContract(
  name: string,
  { make, png }: { make: MakeImageConverter; png: (width: number, height: number) => Promise<Uint8Array> },
  { skip = false } = {},
): void {
  describe.skipIf(skip)(`ImageConverter contract: ${name}`, () => {
    it.each([
      { does: "makes a wide image smaller to the longest side", from: [400, 200], maxSide: 100, to: [100, 50] },
      {
        does: "makes an image smaller when one side alone is too long",
        from: [400, 200],
        maxSide: 300,
        to: [300, 150],
      },
      { does: "makes a high image smaller to the longest side", from: [200, 400], maxSide: 100, to: [50, 100] },
      { does: "keeps the size of an image within the longest side", from: [100, 50], maxSide: 400, to: [100, 50] },
      { does: "keeps an image exactly as long as the longest side", from: [100, 50], maxSide: 100, to: [100, 50] },
    ] as const)("$does", async ({ from: [width, height], maxSide, to }) => {
      const done = await make({ macOs: true }).convert({ bytes: await png(width, height), maxSide });
      expect(done.ok && [done.value.width, done.value.height]).toEqual(to);
      expect(done.ok && done.value.bytes.length).toBeGreaterThan(0);
    });

    it("fails for a file that is no image", async () => {
      const bytes = new TextEncoder().encode("no image");
      expect(await make({ macOs: true }).convert({ bytes, maxSide: 100 })).toEqual({
        ok: false,
        error: {
          code: "extraction_failed",
          retryable: false,
          format: "pdf",
          detail: "the image could not be converted",
        },
      });
    });

    it("misses nothing on macOS", () => {
      expect(make({ macOs: true }).missing()).toBeUndefined();
    });

    it("says it is unavailable on another system, before a conversion and in one", async () => {
      const converter = make({ macOs: false });
      const error = { code: "image_conversion_unavailable", retryable: false };
      const done = await converter.convert({ bytes: await png(10, 10), maxSide: 100 });
      expect([converter.missing(), done]).toEqual([error, { ok: false, error }]);
    });

    it("fails as aborted when the call was already cancelled", async () => {
      const request = { bytes: await png(10, 10), maxSide: 100, signal: AbortSignal.abort() };
      expect(await make({ macOs: true }).convert(request)).toEqual({
        ok: false,
        error: { code: "conversion_aborted", retryable: true, format: "pdf" },
      });
    });
  });
}
