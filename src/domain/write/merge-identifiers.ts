// Resolves a write's `identifiers` change against the book's current map (#563), ported from the
// Old server's src/app/merge-identifiers.ts (ADR-0017). `identifiers` merges by scheme
// (case-insensitive): listed schemes are set, unlisted ones stay, `null` removes one, while
// set-fields replaces the whole map, so the full merged map is what gets written and verified. A
// listed isbn is written as ADR-0033 says, so the ADR-0027 read-back compares with that form.
import type { Book } from "../book/book.js";
import { isbnToWrite } from "../book/isbn.js";
import type { FieldChanges } from "./field-values.js";

/**
 * Return `changes` with `identifiers` (when it is a scheme map) replaced by the book's current
 * identifiers merged with it. Every other field passes through untouched (they replace).
 * Non-map `identifiers` values pass through too, so the field validator still rejects them.
 */
export function mergeIdentifierChanges(book: Pick<Book, "identifiers">, changes: FieldChanges): FieldChanges {
  const listed = changes["identifiers"];
  if (typeof listed !== "object" || listed === null || Array.isArray(listed)) return changes;
  // Calibre stores identifier types lowercased, so `ISBN` and `isbn` are one scheme: fold both
  // sides, or two keys reach Calibre and Calibre picks the winner
  const merged = new Map<string, string>();
  for (const [scheme, value] of Object.entries(book.identifiers)) merged.set(scheme.toLowerCase(), value);
  for (const [scheme, value] of Object.entries(listed)) {
    const key = scheme.toLowerCase();
    if (value === null) merged.delete(key);
    // Every isbn this server writes is a bare ISBN-13 (ADR-0033); a stored, unlisted one stays as it is.
    else merged.set(key, key === "isbn" ? isbnToWrite(value) : value);
  }
  return { ...changes, identifiers: Object.fromEntries(merged) };
}
