// The limits of the images calibre_get_figures returns, and why none can be made. An image costs tokens by its size in
// pixels (width × height / 750), so the longest side is what a call pays for. Pure.
import type { ErrorCode } from "../kernel/error-codes.js";

/** An image as a result carries it. */
export interface WireImage {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
}

/** How large an image a call asks for. */
export type FigureDetail = "standard" | "high";

/** The longest side of an image, in pixels. */
export const DETAIL_SIDES: Record<FigureDetail, number> = { standard: 1024, high: 1568 };

/** What an image that does not fit is made smaller to, one after the other. */
export const SMALLER_SIDES: readonly number[] = [768, 512];

/** What the images of one result may add up to; base64 makes it a third more on the wire. */
export const RESULT_IMAGE_BYTES = 1_500_000;

/** The most images a call returns. */
export const MAX_FIGURES = 3;

type Code<C extends ErrorCode> = C;

/** This machine has no program that makes the image of a result. */
export interface ImageConversionUnavailable {
  code: Code<"image_conversion_unavailable">;
  retryable: false;
}
