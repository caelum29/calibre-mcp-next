// The Outline rules version (GLOSSARY, ADR-0065, ADR-0066) is pinned to what its rules make of a set of
// invented Books: other sections or Matter kinds without a new version fail here, since the Index would
// keep the old ones.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { matterKinds, type PlacedChunk } from "../../../src/domain/outline/matter-kind.js";
import { buildOutline } from "../../../src/domain/outline/book-outline.js";
import { OUTLINE_RULES_VERSION } from "../../../src/domain/outline/rules-version.js";
import { bookPlaces } from "../../../src/domain/outline/place.js";
import { PART_TITLE } from "../../../src/domain/outline/pdf-outline.js";
import { EXPLICIT_CHAPTER } from "../../../src/domain/outline/structure/chapter-numbers.js";
import {
  BIBLIOGRAPHY_TITLE,
  FRONT_MATTER_TITLE,
  INDEX_TITLE,
} from "../../../src/domain/outline/structure/front-matter-titles.js";
import { WORDS_IN_LINES } from "./outline-rules-words.js";
import { SAMPLE_BOOKS, type SampleBook } from "./outline-rules-samples.js";

const CHUNK_CHARS = 400;

/** The Book text cut every 400 characters. */
const cut = (text: string): PlacedChunk[] =>
  Array.from({ length: Math.ceil(text.length / CHUNK_CHARS) }, (_, i) => {
    const charStart = i * CHUNK_CHARS;
    const piece = text.slice(charStart, charStart + CHUNK_CHARS);
    return { charStart, charEnd: charStart + piece.length, text: piece };
  });

/** What the rules make of one Book: what they read from its file, its sections, the kinds of its Chunks. */
const resultOf = (book: SampleBook) => ({
  outlineSources: book.outlineSources,
  outline: buildOutline(book.text, book.outlineSources, book.converter),
  kinds: matterKinds(bookPlaces(book), { totalChars: book.text.length, chunks: book.chunks ?? cut(book.text) }),
});
const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

/** What each version's rules make of the sample Books. A version that shipped keeps its entry as it is. */
const RESULTS = new Map<number, Record<string, string>>([
  [
    1,
    {
      "titles of a PDF outline": "8dc6b44d6f10c4b2",
      "placing a PDF outline": "73d0c1fc3b3cabec",
      "nesting a PDF outline": "e1de578a7cecaf43",
      "nesting an EPUB table of contents": "66d03fa787a42f4f",
      "reading and placing an EPUB table of contents": "459b31a4e191067c",
      "chapter headings in a text": "3211dd23a7330a35",
      "Front matter in a text": "c1437d6034ff22a5",
      "Matter kinds": "7f3c1c99d2f6bf9f",
      "the words in titles": "d1bbbf6a49240be2",
      "the words in lines and bookmarks": "55fda81ce8e24fcb",
    },
  ],
  [
    2, // #1048: no heading in an indented block, and a fence hides headings only when it closes
    {
      "titles of a PDF outline": "8dc6b44d6f10c4b2",
      "placing a PDF outline": "73d0c1fc3b3cabec",
      "nesting a PDF outline": "e1de578a7cecaf43",
      "nesting an EPUB table of contents": "66d03fa787a42f4f",
      "reading and placing an EPUB table of contents": "459b31a4e191067c",
      "chapter headings in a text": "fe6bb9f09e9b227a",
      "Front matter in a text": "6a579c2349ed9491",
      "Matter kinds": "7f3c1c99d2f6bf9f",
      "the words in titles": "d1bbbf6a49240be2",
      "the words in lines and bookmarks": "55fda81ce8e24fcb",
    },
  ],
  [
    3, // #987: an EPUB section also ends at a heading of its level that the table of contents leaves out
    {
      "titles of a PDF outline": "8dc6b44d6f10c4b2",
      "placing a PDF outline": "73d0c1fc3b3cabec",
      "nesting a PDF outline": "e1de578a7cecaf43",
      "nesting an EPUB table of contents": "66d03fa787a42f4f",
      "the end of an EPUB section": "d765f971f692495b",
      "reading and placing an EPUB table of contents": "459b31a4e191067c",
      "chapter headings in a text": "fe6bb9f09e9b227a",
      "Front matter in a text": "6a579c2349ed9491",
      "Matter kinds": "7f3c1c99d2f6bf9f",
      "the words in titles": "d1bbbf6a49240be2",
      "the words in lines and bookmarks": "55fda81ce8e24fcb",
    },
  ],
  [
    4, // #1078: a Ukrainian number word with an apostrophe is a number
    {
      "titles of a PDF outline": "8dc6b44d6f10c4b2",
      "placing a PDF outline": "73d0c1fc3b3cabec",
      "nesting a PDF outline": "e1de578a7cecaf43",
      "nesting an EPUB table of contents": "66d03fa787a42f4f",
      "the end of an EPUB section": "db94fdce914afe84",
      "reading and placing an EPUB table of contents": "459b31a4e191067c",
      "chapter headings in a text": "fe6bb9f09e9b227a",
      "Front matter in a text": "6a579c2349ed9491",
      "Matter kinds": "7f3c1c99d2f6bf9f",
      "the words in titles": "d1bbbf6a49240be2",
      "the words in lines and bookmarks": "55fda81ce8e24fcb",
    },
  ],
]);

const CHANGED = "The Outline rules changed: raise OUTLINE_RULES_VERSION and add what the new version gives to RESULTS";

describe("OUTLINE_RULES_VERSION", () => {
  it.each(Object.entries(SAMPLE_BOOKS))("goes up when the rules make something else of: %s", (family, books) => {
    expect(digest(books.map(resultOf)), CHANGED).toBe(RESULTS.get(OUTLINE_RULES_VERSION)?.[family]);
  });

  // a word added to one of these lists can leave every sample Book as it was
  it("goes up when the rules make something else of: the words in titles", () => {
    const words = [FRONT_MATTER_TITLE, INDEX_TITLE, BIBLIOGRAPHY_TITLE, EXPLICIT_CHAPTER, PART_TITLE].map(String);
    expect(digest(words), CHANGED).toBe(RESULTS.get(OUTLINE_RULES_VERSION)?.["the words in titles"]);
  });

  it("goes up when the rules make something else of: the words in lines and bookmarks", () => {
    expect(digest(WORDS_IN_LINES.map(String)), CHANGED).toBe(
      RESULTS.get(OUTLINE_RULES_VERSION)?.["the words in lines and bookmarks"],
    );
  });
});
