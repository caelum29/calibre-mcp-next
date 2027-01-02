// The Chunk rules version (ADR-0066, #988) is pinned to what its rules make of invented texts, one for each place a
// Chunk can end at: a rule changed without the version fails here, since the Index would keep the old Chunks. The
// marker lines inside a Chunk are pinned to the Figure rules version, which covers them.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FIGURE_RULES_VERSION } from "../../../src/domain/figures/book-figures.js";
import { chunkForEmbedding } from "../../../src/domain/index-text/chunk-cuts.js";
import { bookChunks, embeddedText, type BookToCut } from "../../../src/domain/index-text/chunks.js";
import { markFigures } from "../../../src/domain/index-text/marked-text.js";
import { bookMetadataText } from "../../../src/domain/index-text/metadata-text.js";
import { CHUNK_RULES_VERSION } from "../../../src/domain/index-text/rules-version.js";

const PROSE =
  "The keeper climbed the stairs before dusk, e.g. at four in winter. Was the lamp lit? It was! " +
  "See Fig. 3 for the lens, which turns once in a minute; the clockwork is wound by hand. ";

/** Texts that reach every rule of the cutting. */
const TEXTS: Record<string, string> = {
  headings: Array.from({ length: 24 }, (_, i) => `## Part ${i}\n${PROSE.repeat((i % 5) + 1)}\n### Note\n${PROSE}`).join(
    "\n",
  ),
  paragraphs: Array.from({ length: 30 }, (_, i) => PROSE.repeat((i % 4) + 1)).join("\n\n"),
  lines: Array.from({ length: 60 }, (_, i) => PROSE.repeat((i % 3) + 1)).join("\n"),
  "paragraphs of lines": Array.from({ length: 20 }, (_, i) => `${PROSE.repeat((i % 3) + 2)}\n${PROSE}`).join("\n\n"),
  sentences: PROSE.repeat(60),
  words: "lamp oil wick glass brass ".repeat(400),
  "one word": "x".repeat(6000),
  emoji: "😀".repeat(3000),
  "white space": `${" \n".repeat(1500)}The end.`,
  // a Greek question ends with a semicolon, which ends no sentence in a text of another language
  greek:
    "Ο φύλακας ανέβηκε τη σκάλα πριν από την ομίχλη, όπως κάθε βράδυ. Ποιος άναψε το φως; Κανείς δεν ξέρει! ".repeat(
      60,
    ),
};

const BOOKS = [
  { title: "The harbour light", authors: ["Nell Farrow", "Ivo Marsh"] },
  // longer than the window of the embedder: the least budget decides
  { title: "A very long title ".repeat(40), authors: [] },
];

/** Counters as different as characters and words, so that the budget is reached at other places. */
const COUNTERS = [
  (text: string): number => text.length,
  (text: string): number => Math.ceil(text.length / 4) + 2,
  (text: string): number => (text.match(/[\p{L}\p{N}_]+/gu)?.length ?? 0) + 2,
];

const NO_PLACES = { sections: [], frontMatterEnd: 0, pageStarts: null };

async function cutTexts() {
  const results = [];
  for (const [name, text] of Object.entries(TEXTS)) {
    for (const book of BOOKS) {
      for (const countTokens of COUNTERS) {
        const source: BookToCut = {
          ...book,
          text,
          converter: "raw",
          figures: [],
          language: name === "greek" ? "el" : "en",
        };
        const chunks = await bookChunks(source, { countTokens, places: NO_PLACES });
        results.push(chunks.map(({ charStart, charEnd }) => [charStart, charEnd]));
      }
    }
  }
  return results;
}

const RECORDS = [
  {
    title: "Eﬃcient  lamps",
    authors: ["Nell Farrow", "Ivo Marsh"],
    series: { name: "Harbour lights", index: 2 },
    tags: ["Lamps", "Sea"],
    comments: `<h2>About</h2><p>The <b>lens</b> &amp; its so­ft light&hellip;</p><ul><li>oil</li></ul>${"<p>One more evening at the lamp.</p>".repeat(90)}`,
  },
  { title: "No comments", authors: ["Nell Farrow"], tags: [] },
  { title: "No space", authors: [], tags: [], comments: "x".repeat(2500) },
  { title: "Half a pair", authors: [], tags: [], comments: `a${"😀".repeat(1000)}` },
];

const digest = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Raise CHUNK_RULES_VERSION and add a row when one of these moves. Never edit the row of a version that shipped.
// Sentence ends come from Node's ICU, so a new Node version can move the first one too.
const RESULTS = new Map<number, Record<string, string>>([
  [1, { borders: "b186fe27226320c6", "embedded text": "07d048ff3c7483b1", "metadata text": "59c0cd2afb0fdd51" }],
]);

const CHANGED = "The Chunk rules changed: raise CHUNK_RULES_VERSION and add what the new version gives to RESULTS";

describe("CHUNK_RULES_VERSION", () => {
  it("goes up when a Chunk ends elsewhere, or when another text is embedded", async () => {
    expect(
      {
        borders: digest(await cutTexts()),
        "embedded text": digest(BOOKS.map((book) => embeddedText(book, "The lamp was lit."))),
        "metadata text": digest(RECORDS.map(bookMetadataText)),
      },
      CHANGED,
    ).toEqual(RESULTS.get(CHUNK_RULES_VERSION));
  });
});

/** Words, sentence ends, headings and hostile cases in an order that looks random and never changes. */
function mixedText(seed: number, pieces: readonly string[]): string {
  let state = seed;
  const next = (below: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % below;
  };
  return Array.from({ length: 400 }, () => pieces[next(pieces.length)]).join("");
}

const PIECES = [
  ..."lamp , keeper ,the ,of ,harbour,clockwork , ,  ,. ,. The ,? ,! Lit ,; ,e.g. ,Fig. 3 ,)".split(","),
  "φως; ",
  "Ποιος ",
  "лампа ",
  "сходами, ",
  "т. зв. ",
  "\n",
  "\n\n",
  "\n## ",
  "\n### ",
  "😀",
  "\u{10000}",
  "\u{10FFFF}",
  // whether a sentence ends before the digits is decided by the word after them, near or far
  ...[20, 30, 40, 60, 70, 120].flatMap((length) => [". ", "etc. "].map((end) => end + "12 ".repeat(length / 3))),
];

/** A counter whose tokens are of uneven length, as a real tokenizer's are, so that the search takes more guesses. */
const uneven = (text: string): number => {
  let units = 2;
  for (const char of text) units += /[\p{L}\p{N}]/u.test(char) ? (char > "z" ? 3 : 1) : 2;
  return units;
};

const SMALL_WINDOWS = new Map<number, string>([[1, "c90d9a8f0af02596"]]);

describe("CHUNK_RULES_VERSION, in small windows", () => {
  it("goes up when a limit of the cutting moves", () => {
    const cuts = [1, 2].flatMap((seed) => {
      const text = mixedText(seed, PIECES);
      return [COUNTERS[0], uneven].flatMap((lengthFn) =>
        [undefined, "el"].flatMap((locale) =>
          Array.from({ length: 16 }, (_, i) =>
            chunkForEmbedding(text, {
              budget: 30 + i * 9,
              ...(lengthFn && { lengthFn }),
              ...(locale === undefined ? null : { locale }),
            }).map(({ charStart, charEnd }) => [charStart, charEnd]),
          ),
        ),
      );
    });
    expect(digest(cuts), CHANGED).toBe(SMALL_WINDOWS.get(CHUNK_RULES_VERSION));
  });
});

// The same for the marker lines: another wording or place changes the Chunks of every Book with Figures.
const MARKED = new Map<number, string>([[1, "dc01bcd9614aeda9"]]);

describe("FIGURE_RULES_VERSION", () => {
  it("goes up when the Figure markers in a Chunk change", () => {
    const text = `The stairs\nFigure 1. The lens\n\fA page with no caption line\n\f${PROSE}`;
    const figures = [
      { index: 0, page: 1, label: "1", caption: "The lens" },
      { index: 2, page: 2, label: "2", caption: "The clockwork and the weights that turn the lens, ".repeat(4) },
      { index: 3, page: 9, label: "3", caption: "A Figure with no place in the text" },
    ];
    const marked = (["pdftotext", "ebook-convert"] as const).map(
      (converter) => markFigures({ text, converter, figures }).text,
    );
    expect(
      digest(marked),
      "The Figure markers changed: raise FIGURE_RULES_VERSION and add what the new version gives to MARKED",
    ).toBe(MARKED.get(FIGURE_RULES_VERSION));
  });
});
