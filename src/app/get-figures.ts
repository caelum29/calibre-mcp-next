// Use-case: up to 3 images of a PDF Book, of Figures named by Handles or by Figure labels, or of whole pages. A page
// needs no Book text, so it is shown of a scan too. Domain + ports only.
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import type { FigureDetail, ImageConversionUnavailable } from "../domain/figures/figure-image.js";
import type { NoFigureFormat } from "../domain/figures/figure-errors.js";
import type {
  HandlesOfTwoLibraries,
  InvalidFigureHandle,
  NamedFigures,
  ShownFigures,
} from "../domain/figures/shown-figures.js";
import type { Result } from "../domain/kernel/result.js";
import type { InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { ImageConverter, PdfImageReader } from "./ports/converters.js";
import type { FigureInventorySource } from "./ports/figure-inventory.js";
import type { BookResolver } from "./ports/library-resolver.js";
import type { Clock } from "./ports/runtime.js";

export interface GetFiguresPorts {
  libraries: BookResolver;
  texts: BookTextSource;
  inventories: FigureInventorySource;
  server: Pick<ContentServer, "book" | "formatFile">;
  pdfs: PdfImageReader;
  converter: ImageConverter;
  /** Sets the end of a download. */
  clock: Clock;
}

export interface GetFiguresRequest {
  named: NamedFigures;
  /** Library ID or display name; omitted = the default one. Not read with handles, which name their Library. */
  library?: string | undefined;
  /** Omitted or blank = the PDF, the one Format with images. Not read with handles. */
  format?: string | undefined;
  detail: FigureDetail;
  /** The tool call's signal: cancelling the call stops its download and its programs (#151). */
  signal?: AbortSignal | undefined;
}

/** What can fail once the Library is chosen. */
type FiguresError = Exclude<BookTextError, { code: "format_not_found" }> | NoFigureFormat | InvalidFigureHandle;

export type GetFiguresError =
  | ContentServerError
  | LibraryNotFound
  | InvalidFigureHandle
  | HandlesOfTwoLibraries
  | NoFigureFormat
  | ImageConversionUnavailable
  | InLibrary<FiguresError | ImageConversionUnavailable>;

/** The images of the Figures or pages the request names, with what it named and did not get. */
export function getFigures(
  _ports: GetFiguresPorts,
  _request: GetFiguresRequest,
): Promise<Result<ShownFigures, GetFiguresError>> {
  return Promise.reject(new Error("not implemented"));
}
