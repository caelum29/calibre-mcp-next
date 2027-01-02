// Use-case: up to 3 images of a PDF Book, of Figures named by Handles or by Figure labels, or of whole pages. A page
// needs no Book text, so it is shown of a scan too. Domain + ports only.
import type { ConversionAborted, ExtractionError } from "../domain/book-text/extraction-error.js";
import type { ContentServerError } from "../domain/content-server/content-server-error.js";
import { BOOK_TEXT_DOWNLOAD_MS } from "../domain/content-server/download-total.js";
import { carriesFigures, type Figure } from "../domain/figures/book-figures.js";
import { bookWithoutPdf, noFiguresIn, type NoFigureFormat } from "../domain/figures/figure-errors.js";
import { figureOfHandle, type FigureSource } from "../domain/figures/figure-handle.js";
import {
  DETAIL_SIDES,
  MAX_FIGURES,
  RESULT_IMAGE_BYTES,
  SMALLER_SIDES,
  type FigureDetail,
  type ImageConversionUnavailable,
  type WireImage,
} from "../domain/figures/figure-image.js";
import { figuresByLabel } from "../domain/figures/figure-label.js";
import { pageView, rasterView, type FigureView } from "../domain/figures/figure-view.js";
import {
  handlesByBook,
  type HandlesOfTwoLibraries,
  type InvalidFigureHandle,
} from "../domain/figures/named-handles.js";
import { placedFigures, type PlacedFigures } from "../domain/figures/placed-figures.js";
import {
  addShown,
  addSkipped,
  failureDetail,
  wantedFigure,
  wantedPage,
  type Collected,
  type NamedFigures,
  type ShownFigures,
  type WantedImage,
} from "../domain/figures/shown-figures.js";
import { givenText } from "../domain/kernel/cursor.js";
import { err, ok, type Result } from "../domain/kernel/result.js";
import { inLibrary, type InLibrary } from "../domain/library/in-library.js";
import type { LibraryNotFound } from "../domain/library/library-choice.js";
import type { BookTextError, BookTextSource } from "./ports/book-text.js";
import type { ContentServer } from "./ports/content-server.js";
import type { ImageConverter, OpenedPdf, PdfImageReader } from "./ports/converters.js";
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
  | ExtractionError
  | ImageConversionUnavailable
  | InLibrary<FiguresError | ImageConversionUnavailable>;

type Ends = ImageConversionUnavailable | ConversionAborted;

/** What one Book gives a call. */
interface BookPart {
  source: FigureSource;
  wanted: WantedImage[];
  /** The Figures on the pages of the wanted ones too: the Caption of another ends the crop of one. */
  inBook: readonly Figure[];
}

/** What a call names, looked up: nothing is downloaded for its images yet. */
interface Plan {
  libraryId: string;
  parts: BookPart[];
  /** The Figures past the limit of a call. */
  rest: WantedImage[];
  notFound: string[];
}

/** The images of the Figures or pages the request names, with what it named and did not get. */
export async function getFigures(
  ports: GetFiguresPorts,
  request: GetFiguresRequest,
): Promise<Result<ShownFigures, GetFiguresError>> {
  const missing = ports.converter.missing() ?? ports.pdfs.missing();
  // before any read: a first read of a Book can take a minute, and no image would come of it
  if (missing) return err(missing);
  const plan = await planOf(ports, request);
  return plan.ok ? inLibrary(plan.value.libraryId, await shownOf(ports, request, plan.value)) : plan;
}

function planOf(ports: GetFiguresPorts, request: GetFiguresRequest): Promise<Result<Plan, GetFiguresError>> {
  const { named } = request;
  if (named.by === "handles") return planOfHandles(ports, request, [...new Set(named.handles)]);
  const format = givenText(request.format)?.toLowerCase() ?? "pdf";
  // such a Format needs no Book text: refuse it before a possible conversion
  if (!carriesFigures(format)) return Promise.resolve(err(noFiguresIn(givenText(request.format) ?? format)));
  return planOfBook(ports, request, { ...named, format });
}

/** The Figures of one Book that `handles` name, which share a Library. */
async function planOfHandles(
  ports: GetFiguresPorts,
  { signal }: GetFiguresRequest,
  handles: readonly string[],
): Promise<Result<Plan, GetFiguresError>> {
  const byBook = handlesByBook(handles);
  if (!byBook.ok) return byBook;
  const { libraryId: requested, books } = byBook.value;
  const library = await ports.libraries.resolve({ requested, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const plan: Plan = { libraryId, parts: [], rest: [], notFound: [] };
  for (const book of books) {
    const source = { ...book.source, libraryId };
    const read = await figuresIn(ports, source, signal);
    if (!read.ok) return inLibrary(libraryId, read);
    const { inventory, places } = read.value;
    const wanted: WantedImage[] = [];
    for (const handle of book.handles) {
      const figure = figureOfHandle(handle, source, inventory.figures);
      if (!figure) return inLibrary(libraryId, err({ code: "invalid_handle", reason: "changed", handle }));
      wanted.push(wantedFigure(source, figure, places));
    }
    plan.parts.push({ source, wanted, inBook: inventory.figures });
  }
  return ok(plan);
}

/** What one Book gives a call that names it. */
async function planOfBook(
  ports: GetFiguresPorts,
  { library: requested, signal }: GetFiguresRequest,
  named: Exclude<NamedFigures, { by: "handles" }> & { format: string },
): Promise<Result<Plan, GetFiguresError>> {
  const library = await ports.libraries.resolve({ requested, purpose: "read" });
  if (!library.ok) return library;
  const libraryId = library.value;
  const book = await ports.libraries.bookId(libraryId, named.id);
  if (!book.ok) return inLibrary(libraryId, book);
  const source = { libraryId, bookId: book.value, format: named.format };
  const plan =
    named.by === "labels"
      ? await labelsIn(ports, { source, labels: named.labels, signal })
      : await pagesIn(ports, source, named.pages);
  return inLibrary(libraryId, plan);
}

async function labelsIn(
  ports: GetFiguresPorts,
  { source, labels, signal }: { source: FigureSource; labels: readonly string[]; signal: AbortSignal | undefined },
): Promise<Result<Plan, FiguresError>> {
  const read = await figuresIn(ports, source, signal);
  if (!read.ok) return read;
  const { inventory, places } = read.value;
  const { chosen, rest, notFound } = figuresByLabel(inventory.figures, labels, MAX_FIGURES);
  const wantedOf = (figure: Figure) => wantedFigure(source, figure, places);
  const part = { source, wanted: chosen.map(wantedOf), inBook: inventory.figures };
  return ok({ libraryId: source.libraryId, parts: [part], rest: rest.map(wantedOf), notFound });
}

/** Whole pages, which need the PDF alone: a scan has no Book text and no Figures. */
async function pagesIn(
  { server }: GetFiguresPorts,
  source: FigureSource,
  pages: readonly number[],
): Promise<Result<Plan, FiguresError>> {
  const { libraryId, bookId, format } = source;
  const book = await server.book(libraryId, bookId);
  if (!book.ok) return book;
  if (!book.value) return err({ code: "book_not_found", id: String(bookId), libraryId });
  const { formats } = book.value;
  if (!formats.some((has) => has.toLowerCase() === format)) return err(bookWithoutPdf({ bookId, formats }));
  const asked = [...new Set(pages)];
  // pdftoppm reads a page before the first one as the first
  const wanted = asked.flatMap((page) => (page < 1 ? [] : [wantedPage(source, page)]));
  const notFound = asked.flatMap((page) => (page < 1 ? [String(page)] : []));
  return ok({ libraryId, parts: [{ source, wanted, inBook: [] }], rest: [], notFound });
}

/** The Figures of a Book's PDF, with what their Places are found from. */
async function figuresIn(
  ports: GetFiguresPorts,
  source: FigureSource,
  signal: AbortSignal | undefined,
): Promise<Result<PlacedFigures, FiguresError>> {
  const read = await placedFigures(ports, { ...source, signal });
  if (!read.ok) return err(read.error.code === "format_not_found" ? bookWithoutPdf(read.error) : read.error);
  return read.value ? ok(read.value) : err(noFiguresIn(source.format));
}

/** What a result has so far, the room left in it, and the first image that could not be drawn. */
interface Tray extends Collected {
  notFound: string[];
  bytesLeft: number;
  failure: ExtractionError | undefined;
}

/** Draws what `plan` holds, a Book after another: each PDF is downloaded once. */
async function shownOf(
  ports: GetFiguresPorts,
  request: GetFiguresRequest,
  { libraryId, parts, rest, notFound }: Plan,
): Promise<Result<ShownFigures, ContentServerError | ExtractionError | ImageConversionUnavailable>> {
  const bytesLeft = RESULT_IMAGE_BYTES;
  const tray: Tray = {
    figures: [],
    skipped: [],
    skippedCount: 0,
    notFound: [...notFound],
    bytesLeft,
    failure: undefined,
  };
  for (const part of parts) {
    const drawn = part.wanted.length === 0 ? ok(undefined) : await drawPart(ports, { ...request, part, tray });
    if (!drawn.ok) return drawn;
  }
  const { figures, skipped, failure } = tray;
  // the error alone would not say which names match nothing
  if (figures.length === 0 && failure && tray.notFound.length === 0) return err(failure);
  for (const wanted of rest) addSkipped(tray, wanted, { code: "over_limit" });
  return ok({ libraryId, figures, skipped, skippedCount: tray.skippedCount, notFound: tray.notFound });
}

type Drawing = Pick<GetFiguresRequest, "detail" | "signal"> & { part: BookPart; tray: Tray };

/** Downloads the PDF of a Book and puts its images in the tray; an error ends the whole call. */
async function drawPart(
  ports: GetFiguresPorts,
  drawing: Drawing,
): Promise<Result<undefined, ContentServerError | ExtractionError | ImageConversionUnavailable>> {
  const { part, signal } = drawing;
  const file = await ports.server.formatFile(part.source, {
    endsAt: ports.clock.now() + BOOK_TEXT_DOWNLOAD_MS,
    signal,
  });
  if (!file.ok) return file;
  const formatFile = { format: part.source.format, bytes: file.value };
  const read = await ports.pdfs.open({ file: formatFile, signal }, async (pdf) => {
    for (const wanted of part.wanted) {
      const ended = await drawOne({ pdf, converter: ports.converter }, wanted, drawing);
      if (ended) return err(ended);
    }
    return ok(undefined);
  });
  return read.ok ? read.value : read;
}

/** Puts one image in the tray, or why it has none; what it returns ends the call. */
async function drawOne(
  { pdf, converter }: { pdf: OpenedPdf; converter: ImageConverter },
  wanted: WantedImage,
  { detail, signal, tray, part }: Drawing,
): Promise<Ends | undefined> {
  const drawn = await draw(pdf, wanted, { inBook: part.inBook, longestSide: DETAIL_SIDES[detail] });
  if (!drawn.ok) return failOne(tray, wanted, drawn.error);
  if (!drawn.value) {
    tray.notFound.push(String(wanted.page));
    return undefined;
  }
  const { view, bytes } = drawn.value;
  const fitted = await fit(converter, { bytes, signal }, { detail, bytesLeft: tray.bytesLeft });
  if (!fitted.ok) return failOne(tray, wanted, fitted.error);
  if (fitted.value) {
    tray.bytesLeft -= fitted.value.bytes.length;
    addShown(tray, wanted, { view, image: fitted.value });
  } else {
    addSkipped(tray, wanted, { code: "too_large", alone: tray.bytesLeft === RESULT_IMAGE_BYTES });
  }
  return undefined;
}

/** One image that failed costs itself alone, unless the call was cancelled or this machine can make none. */
function failOne(tray: Tray, wanted: WantedImage, error: ExtractionError | ImageConversionUnavailable) {
  if (error.code === "conversion_aborted" || error.code === "image_conversion_unavailable") return error;
  tray.failure ??= error;
  addSkipped(tray, wanted, { code: "unread", detail: failureDetail(error), retryable: error.retryable });
  return undefined;
}

/** What shows `wanted` and its PNG; undefined when the PDF has no such page. */
async function draw(
  pdf: OpenedPdf,
  { figure, page }: WantedImage,
  { inBook, longestSide }: { inBook: readonly Figure[]; longestSide: number },
): Promise<Result<{ view: FigureView["kind"]; bytes: Uint8Array } | undefined, ExtractionError>> {
  let view: FigureView = { kind: "page", page };
  if (figure) {
    const raster = rasterView(figure);
    const words = raster ? ok(undefined) : await pdf.words(page);
    if (!words.ok) return words;
    const onPage = inBook.filter((other) => other.page === page);
    view = raster ?? pageView(figure, words.value, onPage);
  }
  const png = await pdf.draw(view, longestSide);
  return png.ok ? ok(png.value && { view: view.kind, bytes: png.value }) : png;
}

/** `image` at the detail asked for, or smaller until it fits what is left of the result; undefined when it never does. */
async function fit(
  converter: ImageConverter,
  image: { bytes: Uint8Array; signal: AbortSignal | undefined },
  { detail, bytesLeft }: { detail: FigureDetail; bytesLeft: number },
): Promise<Result<WireImage | undefined, ExtractionError | ImageConversionUnavailable>> {
  let size = Number.POSITIVE_INFINITY;
  for (const maxSide of [DETAIL_SIDES[detail], ...SMALLER_SIDES]) {
    // an image within this side already would come out the same
    if (size <= maxSide) continue;
    const converted = await converter.convert({ ...image, maxSide });
    if (!converted.ok || converted.value.bytes.length <= bytesLeft) return converted;
    size = Math.max(converted.value.width, converted.value.height);
  }
  return ok(undefined);
}

/** getFigures bound to its ports: what the tool injects (ADR-0021). */
export type GetFigures = (request: GetFiguresRequest) => Promise<Result<ShownFigures, GetFiguresError>>;

/** Binds getFigures to its ports; the Slice module calls it through provideOverPorts. */
export const createGetFigures =
  (ports: GetFiguresPorts): GetFigures =>
  (request) =>
    getFigures(ports, request);

/** DI token for {@link GetFigures}. */
export const GET_FIGURES = Symbol("GetFigures");
