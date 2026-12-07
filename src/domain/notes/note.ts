// A Note (GLOSSARY): the text Calibre keeps for a Category item such as an author, a series or a tag,
// not attached to a Book (#181). One shape for a search hit, whose text is Calibre's excerpt, and for
// one item's whole Note. Pure.

/**
 * The first Calibre with the `notes` command, which a search runs. One item's Note needs it too, though
 * its route is older: this server is built for the Calibre that has both (#395).
 */
export const NOTES_SINCE = "9.18";

/** One Category item by its Category's lookup name and its name, in any case. */
export interface NoteRef {
  /** The Category by its Calibre lookup name: `authors`, `series`, `tags`, `#shelf`. */
  category: string;
  /** The Category item's name (`Jane Austen`); Calibre matches it in any case. */
  item: string;
}

/** One Note, or Calibre's excerpt of one, with the Category item it belongs to. */
export interface Note extends NoteRef {
  /** Calibre's excerpt of its searchable text for a search hit; the whole Note as Markdown for one item. */
  text: string;
  /** True for a search hit's excerpt, false for an item's whole Note. */
  excerpt: boolean;
}

/** What Calibre holds for one Category item: its Note, no Note, no such item, or a Category without Notes. */
export type ItemNote =
  | { found: "note"; note: Note }
  | { found: "no_note" }
  | { found: "no_item" }
  | { found: "no_notes_in_category" };

/**
 * A search hit as a Note: Calibre searches an item's name and Note as one text, the name on its first
 * line, so an excerpt from the start repeats the name, which the hit already gives (#181).
 */
export function noteExcerpt(category: string, item: string, snippet: string): Note {
  const nameLine = `${item}\n`;
  const text = snippet.startsWith(nameLine) ? snippet.slice(nameLine.length) : snippet;
  return { category, item, text: text.trim(), excerpt: true };
}
