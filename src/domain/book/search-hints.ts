// The Search hints of an expression (GLOSSARY, ADR-0042): lines a result adds when the expression
// probably does not mean what the agent intended. It is still sent and answered. Pure.
import { oneLine } from "../kernel/one-line.js";

/** The search terms every Library has: those of Calibre's built-in Fields, and its own. */
export const STANDARD_SEARCH_TERMS: readonly string[] = [];

/** An odd number of `"` not escaped with a backslash: one quote is never closed. */
function hasUnclosedQuote(query: string): boolean {
  return (query.match(/(?<!\\)"/g) ?? []).length % 2 === 1;
}

/**
 * A hint for a search that found no Book. Calibre 9.19 does not refuse an unclosed quote: it
 * searches the rest of the expression literally, so a typo looks like an empty result.
 */
export function searchHint(query: string, total: number): string | null {
  if (total > 0 || !hasUnclosedQuote(query)) return null;
  return `The expression has an unclosed quote ("), so Calibre searched the rest of it literally. Closed at the end, it reads ${oneLine(query)}"`;
}

/** Whether `query` names a word that only the Library can say is a Field. */
export function needsLibraryTerms(query: string): boolean {
  throw new Error(`not implemented: needsLibraryTerms(${query})`);
}

/** The Search hints of an expression that matched `total` Books, in their fixed order. */
export function searchHints(search: { query: string; total: number }, libraryTerms?: readonly string[]): string[] {
  throw new Error(`not implemented: searchHints(${search.query}, ${libraryTerms?.length})`);
}
