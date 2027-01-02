// The metadata text of a Book in the Index: its Calibre record as plain text, so that a Book of images, or one with
// next to no text, still has something to embed and to find by words. Ported from the Old server's
// src/domain/book-metadata-text.ts.

import type { Book } from "../book/book.js";
import { htmlPlainLines } from "../book-text/html-markdown.js";
import { characterClean } from "../book-text/normalise.js";

/** How much of the Comments goes in: about one Chunk, and more than three of four Books of a Library of programming books have. */
export const BLURB_MAX_CHARS = 1800;

/** The metadata text of one Book. */
export interface BookMetadataText {
  text: string;
  /** How much of it is Comments; 0 without any. */
  blurbChars: number;
}

/**
 * Title, authors, series and tags, one per line, then a blank line and the start of the Comments. The lines have no
 * labels: a label would stand in every Book and match every query that holds the word. Each part is cleaned as Book
 * text is, so that `ﬁ` and a soft hyphen stem alike in both.
 */
export function bookMetadataText(
  book: Pick<Book, "title" | "authors" | "series" | "tags" | "comments">,
): BookMetadataText {
  const head = [book.title, book.authors.join(", "), book.series?.name ?? "", book.tags.join(", ")].flatMap(
    (part) => characterClean(part).trim() || [],
  );
  const blurb = cutAtWord(characterClean(htmlPlainLines(book.comments ?? "")), BLURB_MAX_CHARS);
  return { text: blurb ? `${head.join("\n")}\n\n${blurb}` : head.join("\n"), blurbChars: blurb.length };
}

/** At most `max` characters, cut at the last white space within them; a hard cut when there is none. */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const space = Math.max(head.lastIndexOf(" "), head.lastIndexOf("\n"));
  const cut = text.slice(0, space > 0 ? space : max);
  // a hard cut can split a surrogate pair, and half of one is no valid text
  return (/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut).trimEnd();
}
