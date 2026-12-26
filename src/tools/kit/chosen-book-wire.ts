// One Book of a chosen set (calibre_find_duplicates, calibre_merge_books) in structuredContent: its schema
// fields and its value under their wire names (ADR-0008), shared so both tools describe a Book alike.
import { z } from "zod";
import type { ChosenBook } from "../../domain/curation/duplicate-run.js";

// Optional, not nullable: an absent value costs no schema characters (ADR-0010 budget). Plain numbers, not
// .int(): each integer bound costs about 100 characters of it.
export const CHOSEN_BOOK_FIELDS = {
  book_id: z.number(),
  title: z.string(),
  authors: z.array(z.string()),
  formats: z.array(z.string()),
  isbn: z.string().optional(),
  published: z.string().optional(),
  languages: z.array(z.string()),
  annotation_count: z.number().optional(),
};

/** One Book under its wire names; no ISBN, publication date or Annotation count is left out. */
export const chosenBookWire = (book: ChosenBook) => {
  const { id, title, authors, formats, isbn, published, languages, annotationCount } = book;
  return {
    book_id: id,
    title,
    authors,
    formats,
    ...(isbn !== null && { isbn }),
    ...(published !== null && { published }),
    languages,
    ...(typeof annotationCount === "number" && { annotation_count: annotationCount }),
  };
};
