// How FakeContentServer moves lastModified (#290): as Calibre does, a write stamps the Books whose
// stored values it changed and leaves the others alone (Cache.set_field and rename_items, v9.19.0).
import { isDeepStrictEqual } from "node:util";
import type { Book } from "../../src/domain/book/book.js";

// later than any lastModified a builder or a recording of the Test library has
const FIRST_WRITE = Date.UTC(2027, 0, 1);

/** A time source without a real clock: each call is one second after the last. */
export function steppingNow(): () => number {
  let writes = 0;
  return () => FIRST_WRITE + 1000 * writes++;
}

/** `after` with each Book that differs from the one `before` had under its id last modified at `time`. */
export function stampChanged(before: readonly Book[], after: readonly Book[], time: number): Book[] {
  const held = new Map(before.map((book) => [book.id, book]));
  const lastModified = new Date(time).toISOString().replace("Z", "+00:00");
  const unchanged = (book: Book): boolean => {
    const old = held.get(book.id);
    // the same object needs no deep comparison (#363)
    return old === book || isDeepStrictEqual(old, book);
  };
  return after.map((book) => (unchanged(book) ? book : { ...book, lastModified }));
}
