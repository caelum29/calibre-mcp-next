// ImageConverter adapter (ADR-0058): macOS's own sips makes an image smaller and writes it as PNG and as JPEG, and the
// smaller file wins: a drawing stays a PNG, a photograph becomes a JPEG. No image library is installed for it, which
// is why other systems have no images.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConvertRequest, ImageConverter } from "../../app/ports/converters.js";
import { conversionAborted, type ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { ImageConversionUnavailable, WireImage } from "../../domain/figures/figure-image.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { anySignal, runConverter, type RunLimits } from "./run-converter.js";

/** Where sips is, and how long a run of it may take. */
export interface SipsImageConverterOptions {
  /** Undefined on any system but macOS. */
  sips: string | undefined;
  /** Per run; default one minute. */
  timeoutMs?: number;
  /** The shutdown signal (#150); each call can add its own (#151). */
  signal?: RunLimits["signal"];
}

type Converted<T> = Result<T, ExtractionError | ImageConversionUnavailable>;

const UNAVAILABLE: ImageConversionUnavailable = { code: "image_conversion_unavailable", retryable: false };
// the images are those of a PDF's Figures and pages
const FORMAT = "pdf";
const JPEG_QUALITY = "80";

const failed = (detail: string): Converted<never> =>
  err({ code: "extraction_failed", retryable: false, format: FORMAT, detail });
const UNREADABLE = failed("the image could not be converted");

type RunSips = (args: string[]) => Promise<Converted<string>>;

/** The size sips reports for `file`; a file that is no image has none. */
async function sizeOf(run: RunSips, file: string): Promise<Converted<{ width: number; height: number }>> {
  const report = await run(["-g", "pixelWidth", "-g", "pixelHeight", file]);
  if (!report.ok) return report;
  const [width, height] = ["Width", "Height"].map((side) =>
    Number(new RegExp(String.raw`pixel${side}: (\d+)`).exec(report.value)?.[1]),
  );
  return width && height ? ok({ width, height }) : UNREADABLE;
}

/** `input` within `maxSide`, as the smaller of its two files in `dir`. */
async function smaller(run: RunSips, { dir, input }: { dir: string; input: string }, maxSide: number) {
  const size = await sizeOf(run, input);
  if (!size.ok) return size;
  // -Z makes a smaller image larger too
  const resize = Math.max(size.value.width, size.value.height) > maxSide ? ["-Z", String(maxSide)] : [];
  const [png, jpeg] = [join(dir, "out.png"), join(dir, "out.jpg")];
  const runs = await Promise.all([
    run([...resize, "-s", "format", "png", input, "--out", png]),
    run([...resize, "-s", "format", "jpeg", "-s", "formatOptions", JPEG_QUALITY, input, "--out", jpeg]),
  ]);
  const broken = runs.find((done) => !done.ok);
  if (broken && !broken.ok) return broken;
  const [pngBytes, jpegBytes] = await Promise.all([readFile(png), readFile(jpeg)]);
  const usesPng = pngBytes.length <= jpegBytes.length;
  const made = await sizeOf(run, usesPng ? png : jpeg);
  if (!made.ok) return made;
  const image: WireImage = {
    bytes: usesPng ? pngBytes : jpegBytes,
    mimeType: usesPng ? "image/png" : "image/jpeg",
    ...made.value,
  };
  return ok(image);
}

/** An {@link ImageConverter} over sips. */
export function createSipsImageConverter({ sips, timeoutMs = 60_000, ...options }: SipsImageConverterOptions) {
  async function convert({ bytes, maxSide, signal: call }: ConvertRequest): Promise<Converted<WireImage>> {
    if (sips === undefined) return err(UNAVAILABLE);
    const signal = anySignal(options.signal, call);
    const run: RunSips = async (args) => {
      const outcome = await runConverter(sips, args, { timeoutMs, signal, captureStdout: true });
      if (outcome.kind === "missing") return err(UNAVAILABLE);
      if (outcome.kind === "aborted") return err(conversionAborted(FORMAT));
      if (outcome.kind === "timeout") {
        return err({ code: "conversion_timeout", retryable: true, format: FORMAT, seconds: timeoutMs / 1000 });
      }
      return outcome.exitCode === 0 ? ok(outcome.stdout ?? "") : UNREADABLE;
    };
    const dir = await mkdtemp(join(tmpdir(), "calibre-mcp-next-image-")).catch(() => undefined);
    if (dir === undefined) return failed("its temporary copy could not be written");
    try {
      // sips goes by the content, not by this name
      const input = join(dir, "in");
      await writeFile(input, bytes, { mode: 0o600 });
      return await smaller(run, { dir, input }, maxSide);
    } catch {
      return failed("its temporary copy could not be written");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return { missing: () => (sips === undefined ? UNAVAILABLE : undefined), convert } satisfies ImageConverter;
}
