// In-memory ImageConverter for use-case tests (ADR-0014): reads the size from a PNG's header, scales it as the real one
// does and gives as many bytes as a test says an image of that longest side has. It records every conversion.
import type { ConvertRequest, ImageConverter } from "../../src/app/ports/converters.js";
import { conversionAborted } from "../../src/domain/book-text/extraction-error.js";
import type { ImageConversionUnavailable, WireImage } from "../../src/domain/figures/figure-image.js";
import { err, ok } from "../../src/domain/kernel/result.js";

const PNG_SIGNATURE = "89504e470d0a1a0a";

export class FakeImageConverter implements ImageConverter {
  /** The longest side every `convert` call allowed, in order. */
  readonly sides: number[] = [];
  readonly #bytesAt: (maxSide: number) => number;
  #unavailable = false;

  /** `bytesAt` is how many bytes an image comes out with when its longest side may be `maxSide`. */
  constructor(bytesAt: (maxSide: number) => number = () => 1000) {
    this.#bytesAt = bytesAt;
  }

  /** From now on this machine is no Mac. */
  leaveMacOs(): void {
    this.#unavailable = true;
  }

  missing(): ImageConversionUnavailable | undefined {
    return this.#unavailable ? { code: "image_conversion_unavailable", retryable: false } : undefined;
  }

  convert({ bytes, maxSide, signal }: ConvertRequest) {
    const missing = this.missing();
    if (missing) return Promise.resolve(err(missing));
    if (signal?.aborted) return Promise.resolve(err(conversionAborted("pdf")));
    this.sides.push(maxSide);
    const file = Buffer.from(bytes);
    if (file.subarray(0, 8).toString("hex") !== PNG_SIGNATURE) {
      const detail = "the image could not be converted";
      return Promise.resolve(err({ code: "extraction_failed", retryable: false, format: "pdf", detail } as const));
    }
    const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const image: WireImage = {
      bytes: new Uint8Array(this.#bytesAt(maxSide)),
      mimeType: "image/png",
      width: Math.round(width * scale),
      height: Math.round(height * scale),
    };
    return Promise.resolve(ok(image));
  }
}
