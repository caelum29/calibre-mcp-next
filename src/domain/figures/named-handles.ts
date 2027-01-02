// The Handles one call names, by Book: each Book is read and downloaded once. All are of one Library, as a result names
// one. Pure.
import { err, ok, type Result } from "../kernel/result.js";
import { sourceOfHandle, type FigureSource } from "./figure-handle.js";

/** A Figure handle that names no Figure of this server's. */
export interface InvalidFigureHandle {
  code: "invalid_handle";
  /** `changed`: the Figure at its index is another one now, as in a replaced file. */
  reason: "unreadable" | "changed";
  handle: string;
}

/** Handles of more than one Library in a call, whose result names one. */
export interface HandlesOfTwoLibraries {
  code: "invalid_input";
  reason: "handles_of_two_libraries";
}

/** The Handles of one Library, those of a Book together. */
export interface HandlesByBook {
  /** Undefined without a Handle. */
  libraryId: string | undefined;
  books: { source: FigureSource; handles: string[] }[];
}

/** `handles` by the Book they name, in the order the Books are first named. */
export function handlesByBook(
  handles: readonly string[],
): Result<HandlesByBook, InvalidFigureHandle | HandlesOfTwoLibraries> {
  const books = new Map<string, { source: FigureSource; handles: string[] }>();
  for (const handle of handles) {
    const source = sourceOfHandle(handle);
    if (!source) return err({ code: "invalid_handle", reason: "unreadable", handle });
    const key = JSON.stringify([source.libraryId, source.bookId, source.format]);
    const book = books.get(key) ?? { source, handles: [] };
    book.handles.push(handle);
    books.set(key, book);
  }
  const libraries = new Set([...books.values()].map(({ source }) => source.libraryId));
  if (libraries.size > 1) return err({ code: "invalid_input", reason: "handles_of_two_libraries" });
  return ok({ libraryId: [...libraries][0], books: [...books.values()] });
}
