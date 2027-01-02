// ImageConverter adapter (ADR-0058): macOS's own sips makes an image smaller and writes it as PNG and as JPEG, and the
// smaller file wins: a drawing stays a PNG, a photograph becomes a JPEG. No image library is installed for it, which
// is why other systems have no images.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ConvertRequest, ImageConverter } from "../../app/ports/converters.js";
import type { ExtractionError } from "../../domain/book-text/extraction-error.js";
import type { ImageConversionUnavailable, WireImage } from "../../domain/figures/figure-image.js";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import { anySignal, runConverter, type RunLimits } from "./run-converter.js";
import { stoppedRun, withTempCopy, type TempCopy } from "./temp-copy.js";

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

const failed = (detail: string, retryable = false): Converted<never> =>
  err({ code: "extraction_failed", retryable, format: FORMAT, detail });
const UNREADABLE = failed("the image could not be converted");
const KILLED = failed("sips stopped before it was done", true);
const NO_COPY = failed("its temporary copy could not be written");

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
async function smaller(run: RunSips, { dir, input }: TempCopy, maxSide: number) {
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
  const [pngBytes, jpegBytes] = await Promise.all([png, jpeg].map((file) => readFile(file).catch(() => undefined)));
  if (!pngBytes || !jpegBytes) return UNREADABLE;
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
      if (outcome.kind !== "exited") return err(stoppedRun(outcome.kind, FORMAT, timeoutMs));
      if (outcome.exitCode === null) return KILLED;
      return outcome.exitCode === 0 ? ok(outcome.stdout ?? "") : UNREADABLE;
    };
    // sips goes by the content, not by the name
    const copied = { bytes, prefix: "calibre-mcp-next-image-", name: "in" };
    return withTempCopy<Converted<WireImage>>(copied, NO_COPY, (copy) => smaller(run, copy, maxSide));
  }

  return { missing: () => (sips === undefined ? UNAVAILABLE : undefined), convert } satisfies ImageConverter;
}
