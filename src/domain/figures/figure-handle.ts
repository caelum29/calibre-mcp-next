// The Handle of a Figure (GLOSSARY, ADR-0061): a short name for a later call, which needs no Book or Format beside it.
// Unsigned: it selects nothing the caller could not ask for by label. Its check value tells when the Figure index
// has come to mean another Figure, as in a replaced file. Pure.
import { fnv1a } from "../kernel/checksum.js";
import type { Figure } from "./book-figures.js";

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
