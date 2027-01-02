// The Handle of a Figure (GLOSSARY, ADR-0061): a short name for a later call, which needs no Book or Format beside it.
// Unsigned: it selects nothing the caller could not ask for by label. Its check value tells when the Figure index
// has come to mean another Figure, as in a replaced file. Pure.
import { fnv1a } from "../kernel/checksum.js";
import { carriesFigures, type Figure } from "./book-figures.js";

/** The Format a Figure belongs to, and the Book that has it. */
export interface FigureSource {
  libraryId: string;
  bookId: number;
  /** Lower case. */
  format: string;
}

/** `<Library ID>/<book id>/<Format>/<Figure index>/<check value>`; a Library ID is a folder name, so it has no slash. */
export function figureHandle(
  { libraryId, bookId, format }: FigureSource,
  { index, label, page, caption }: Pick<Figure, "index" | "label" | "page" | "caption">,
): string {
  return [libraryId, bookId, format, index, fnv1a(JSON.stringify([label, page, caption]))].join("/");
}

// the Library ID is all before the last four parts, whatever characters it has
const HANDLE = /^(.+)\/(\d+)\/([a-z\d]+)\/\d+\/[\da-f]{1,8}$/u;

/** The Format a Handle names, and its Book; undefined for a text that is no Handle of a Figure. */
export function sourceOfHandle(handle: string): FigureSource | undefined {
  const [, libraryId, bookId, format] = HANDLE.exec(handle) ?? [];
  if (libraryId === undefined || format === undefined || !carriesFigures(format)) return undefined;
  return { libraryId, bookId: Number(bookId), format };
}

/** The Figure `handle` names among those of its `source`; undefined once another one has come to its index. */
export const figureOfHandle = (handle: string, source: FigureSource, figures: readonly Figure[]): Figure | undefined =>
  figures.find((figure) => figureHandle(source, figure) === handle);
