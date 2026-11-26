// Passages: where a query matches inside one Book text. Stub for the failing test of #23.

/** One match: where it starts in the Book text and how long it is, in UTF-16 code units. */
export interface TextMatch {
  index: number;
  length: number;
}

/** A Passage as the tool reports it: its offset for calibre_read_book and a short excerpt. */
export type Passage = { offset: number; excerpt: string };

/** How a query matches: a phrase, all of its words close together, or a regular expression. */
export type PassageMode = "literal" | "keyword" | "regex";

/** Most matches a search collects; a query that matches more says so instead of counting on. */
export const MAX_MATCHES = 1000;

export function findLiteral(_text: string, _phrase: string): TextMatch[] {
  return [];
}

export function findKeywords(_text: string, _words: string[]): TextMatch[] {
  return [];
}

export function passageAt(_text: string, _match: TextMatch): Passage {
  return { offset: -1, excerpt: "" };
}
