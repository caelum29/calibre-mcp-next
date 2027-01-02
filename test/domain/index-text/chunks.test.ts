// The Chunks of a Book text (#988): the Old server's borders on the retrieval corpus, the way back from each Chunk to
// the clean Book text, and what does not depend on the Outline.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { bookFigures } from "../../../src/domain/figures/book-figures.js";
import { buildInventory, type FigureInventory } from "../../../src/domain/figures/inventory.js";
import { injectFigureMarkers } from "../../../src/domain/figures/markers.js";
import { bookChunks, embeddedText, type BookToCut, type Chunk } from "../../../src/domain/index-text/chunks.js";
import type { MarkedFigure } from "../../../src/domain/index-text/marked-text.js";
import { detectBookLanguage } from "../../../src/domain/language/detect.js";
import { bookPlaces, type BookPlaces } from "../../../src/domain/outline/place.js";
import { loadCorpus } from "../../eval/retrieval/golden-set.js";

const span = z.tuple([z.number(), z.number()]);
const oldChunks = z.object({
  books: z.array(
    z.object({
      bookId: z.number(),
      language: z.string(),
      /** Borders in the text with markers, by the counter of the eval's hash tier. */
      hash: z.array(span),
      /** The same by the tokenizer of multilingual-e5-small. */
      model: z.array(span),
      /** Tokens of `passage: ` with the line of title and authors. */
      prefixTokens: z.number(),
      /** Every slice the Old server measured with that tokenizer: start, end, tokens. */
      counts: z.array(z.tuple([z.number(), z.number(), z.number()])),
    }),
  ),
});

// Recorded with the Old server's own encoder (src/semantic/book-encoder.ts at dfe9a8e5) and the tokenizer that
// src/domain/models/model-pins.ts pins. The counts stand in for the tokenizer, a file of 17 MB.
const recorded = oldChunks.parse(
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/old-chunks.json"), "utf8")),
).books;
const corpus = loadCorpus(join(import.meta.dirname, "../../eval/retrieval"));

const NO_PLACES: BookPlaces = { sections: [], frontMatterEnd: 0, pageStarts: null };

/** A corpus Book as the eval's ranking gets it: every Figure is placed as in a PDF. */
const toCut = (book: (typeof corpus)[number]): BookToCut => ({
  ...book,
  converter: "pdftotext",
  language: detectBookLanguage(book.text),
});

/** The text the Old server cut: the eval's harness placed the markers by the same rules. */
function withMarkers({ text, figures }: (typeof corpus)[number]): string {
  const inventory: FigureInventory = {
    entries: figures.map((figure) => ({ ...figure, source: "page-render" })),
    pageCount: 1,
    scanned: false,
    counts: { figures: figures.length, uncaptioned: 0, pageRender: figures.length },
  };
  return injectFigureMarkers(text, inventory, "pdf").text;
}

/** The counter of the Old server's hash embedder: words, and the two special tokens. */
const countWords = (text: string): number => (text.match(/[\p{L}\p{N}_]+/gu)?.length ?? 0) + 2;

/** The recorded tokenizer. It knows the slices the Old server measured and no others. */
function recordedTokens(marked: string, { prefixTokens, counts }: (typeof recorded)[number]) {
  const known = new Map(counts.map(([start, end, tokens]) => [marked.slice(start, end), tokens]));
  return (text: string): number => {
    if (text.startsWith("passage: [")) return prefixTokens;
    const tokens = known.get(text);
    if (tokens === undefined) throw new Error(`the Old server never measured this slice of ${text.length} characters`);
    return tokens;
  };
}

/** One token per character, and a line of title and authors that leaves `budget` characters for a Chunk. */
const characters =
  (budget: number) =>
  (text: string): number =>
    text.startsWith("passage: [") ? 512 - budget : text.length;

const markedSpans = (chunks: readonly Chunk[]) => chunks.map(({ marked }) => [marked.start, marked.end]);
const cleanSlices = (text: string, chunks: readonly Chunk[]) =>
  chunks.map(({ charStart, charEnd }) => text.slice(charStart, charEnd));

describe("bookChunks: the Old server's borders", () => {
  it("has a recording of every corpus Book", () => {
    expect(recorded.map(({ bookId }) => bookId)).toEqual(corpus.map(({ bookId }) => bookId));
    expect(corpus).toHaveLength(34);
    expect(corpus.filter(({ figures }) => figures.length > 0)).toHaveLength(6);
  });

  it.each(corpus.map((book, i) => ({ book, old: recorded[i]!, name: `${book.bookId} ${book.title}` })))(
    "cuts $name where the Old server did, and each Chunk finds its clean text",
    async ({ book, old }) => {
      const source = toCut(book);
      expect(source.language).toBe(old.language);
      const marked = withMarkers(book);

      const byWords = await bookChunks(source, { countTokens: countWords, places: NO_PLACES });
      const byTokens = await bookChunks(source, { countTokens: recordedTokens(marked, old), places: NO_PLACES });
      expect(markedSpans(byWords)).toEqual(old.hash);
      expect(markedSpans(byTokens)).toEqual(old.model);

      for (const chunks of [byWords, byTokens]) {
        expect(chunks.map(({ text }) => text)).toEqual(
          chunks.map((chunk) => marked.slice(chunk.marked.start, chunk.marked.end)),
        );
        expect(cleanSlices(book.text, chunks)).toEqual(
          chunks.map(({ text }) => text.replaceAll(/^\[image #\d+: page 1, ".*"\]\n/gm, "")),
        );
      }
    },
  );
});

const figure = (caption: string): MarkedFigure => ({ index: 0, page: 1, label: "1", caption });

/** Each Chunk of `text` with its slice of the clean Book text, 80 characters at most. */
const cut = async (text: string, caption: string) => {
  const source: BookToCut = { text, converter: "pdftotext", figures: [figure(caption)], title: "T", authors: [] };
  const chunks = await bookChunks(source, { countTokens: characters(80), places: NO_PLACES });
  const clean = cleanSlices(text, chunks);
  return chunks.map((chunk, i) => [chunk.text, clean[i]]);
};

describe("bookChunks: borders at Figure markers", () => {
  it("gives a Chunk that is one marker an empty span where the marker stands", async () => {
    const before = "The keeper climbed the stairs at dusk and lit the lamp before the fog came in.\n";
    const after = "Figure 1. The lamp room of the harbour light\n";
    const rest = "The glass was cleaned twice a day, in the morning and again before the ships ";
    const text = `${before}${after}${rest}were due.\n`;
    expect(await cut(text, "The lamp room of the harbour light")).toEqual([
      [before, before], // ends next to the marker
      ['[image #0: page 1, "Figure 1. The lamp room of the harbour light"]\n', ""],
      [after, after], // starts next to it
      [rest, rest],
      ["were due.\n", "were due.\n"],
    ]);
  });

  it("carries the clean text of each Chunk, also of one that ends, lies or starts inside a marker", async () => {
    const caption = `The lamp room of the harbour light with its brass rail, the clockwork and ${"a lens ".repeat(8)}`;
    const text = `The keeper climbed the stairs.\nFigure 1. ${caption}\nThe glass was cleaned.\n`;
    const source: BookToCut = { text, converter: "pdftotext", figures: [figure(caption)], title: "T", authors: [] };
    const chunks = await bookChunks(source, { countTokens: characters(80), places: NO_PLACES });
    expect(chunks.map(({ cleanText }) => cleanText).join("")).toBe(text);
    expect(chunks.map(({ cleanText }) => cleanText)).toEqual(cleanSlices(text, chunks));
    expect(chunks.some(({ cleanText }) => cleanText === "")).toBe(true);
  });

  it("finds the clean text of Chunks that end, lie and start inside a marker", async () => {
    const caption =
      "The lamp room of the harbour light with its brass rail, the clockwork that turns the lens and the keeper's desk";
    const text = `The keeper climbed the stairs.\nFigure 1. ${caption}\nThe glass was cleaned.\n`;
    expect(await cut(text, caption)).toEqual([
      ['The keeper climbed the stairs.\n[image #0: page 1, "Figure 1. ', "The keeper climbed the stairs.\n"],
      ["The lamp room of the harbour light with its brass rail, the clockwork that ", ""],
      ["turns the lens and the keeper's de…\"]\nFigure 1. ", "Figure 1. "],
      ...[
        "The lamp room of the harbour light with its brass rail, the clockwork that ",
        "turns the lens and the keeper's desk\nThe glass was cleaned.\n",
      ].map((same) => [same, same]),
    ]);
  });

  it("has in each Chunk the clean text of its span and parts of markers, whatever the text and the budget", async () => {
    const line = fc.constantFrom("The lamp was lit.", "Figure 1. A lens", "Figure 2. The stairs to the lamp", "", "\f");
    await fc.assert(
      fc.asyncProperty(
        fc.array(line, { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 64, max: 90 }),
        async (lines, budget) => {
          const text = lines.join("\n");
          const figures = [
            { index: 0, page: 1, label: "1", caption: "A lens" },
            { index: 1, page: 2, label: "2", caption: "The stairs to the lamp" },
          ];
          const source: BookToCut = { text, converter: "pdftotext", figures, title: "T", authors: [] };
          const entries = figures.map((each) => ({ ...each, captioned: true }));
          const marked = injectFigureMarkers(text, { entries }, "pdf");
          // whether each character of the text with markers belongs to a marker
          const inMarker = Array.from({ length: marked.text.length }, () => false);
          for (const { charOffset } of marked.markers) {
            inMarker.fill(true, charOffset, marked.text.indexOf("\n", charOffset) + 1);
          }
          const chunks = await bookChunks(source, { countTokens: characters(budget), places: NO_PLACES });
          expect(cleanSlices(text, chunks)).toEqual(
            chunks.map((chunk) =>
              chunk.text
                .split("")
                .filter((_, i) => !inMarker[chunk.marked.start + i])
                .join(""),
            ),
          );
        },
      ),
    );
  });

  it("covers the clean Book text with no gap and no overlap, whatever the text and the budget", async () => {
    const line = fc.constantFrom("The lamp was lit.", "Figure 1. A lens", "Figure 2. The stairs to the lamp", "", "\f");
    await fc.assert(
      fc.asyncProperty(
        fc.array(line, { minLength: 1, maxLength: 12 }),
        fc.integer({ min: 64, max: 90 }),
        async (lines, budget) => {
          const text = `${lines.join("\n")}\nThe end.`;
          const figures = [
            { index: 0, page: 1, label: "1", caption: "A lens" },
            { index: 1, page: 1, label: "2", caption: "The stairs to the lamp" },
          ];
          const source: BookToCut = { text, converter: "pdftotext", figures, title: "T", authors: [] };
          const chunks = await bookChunks(source, { countTokens: characters(budget), places: NO_PLACES });
          let position = 0;
          for (const { charStart, charEnd } of chunks) {
            // only white space may be left out between two Chunks
            expect(text.slice(position, charStart).trim()).toBe("");
            expect(charStart).toBeGreaterThanOrEqual(position);
            position = charEnd;
          }
          expect(position).toBe(text.length);
        },
      ),
    );
  });

  it("places the Figures of a cached inventory where the Old server placed those of the file", async () => {
    const pageText = [
      "Figure 1.1. Eﬃcient lamps of the har-\nbour\nThe keeper cleaned the glass.\n",
      `Figure 1.2. ${"The clockwork and the weights, the lens and the rail, ".repeat(5)}\n`,
    ].join("\f");
    const { text } = normaliseText(pageText, ruleSetsFor("pdftotext"));
    const { figures } = bookFigures(text, "pdftotext", { pageText, rasters: [] });
    const source: BookToCut = { text, converter: "pdftotext", figures, title: "T", authors: [] };
    const chunks = await bookChunks(source, { countTokens: characters(400), places: NO_PLACES });
    const old = injectFigureMarkers(text, buildInventory(pageText, []), "pdf");
    expect(old.markers).toHaveLength(2);
    expect(chunks.map((chunk) => chunk.text).join("")).toBe(old.text);
  });

  it("places no marker by page in a text without page breaks", async () => {
    const source: BookToCut = {
      text: "The lamp was lit.",
      converter: "ebook-convert",
      figures: [figure("A lens")],
      title: "T",
      authors: [],
    };
    const chunks = await bookChunks(source, { countTokens: characters(80), places: NO_PLACES });
    expect(chunks.map(({ text }) => text)).toEqual(["The lamp was lit."]);
  });
});

const page = (title: string) => `${title}\n${"The keeper cleaned the glass twice a day. ".repeat(8)}\f`;

describe("bookChunks: the Outline", () => {
  const caption = "The lamp room of the harbour light, seen from the stairs";
  const contents = "Contents\nThe stairs ..... 2\nThe lamp room ..... 3\f";
  const text = `${contents}${page("The stairs")}${page("The lamp room")}`;
  const source: BookToCut = {
    text,
    converter: "pdftotext",
    figures: [{ index: 0, page: 1, label: "1", caption }],
    title: "The harbour light",
    authors: ["Nell Farrow"],
  };
  const pdfOutline = ["Contents", "The stairs", "The lamp room"].map((title, i) => ({ title, level: 1, page: i + 1 }));
  const places = bookPlaces({ format: "pdf", text, outlineSources: { pdfOutline } });
  const countTokens = characters(150);

  it("decides the Matter kind by the span in the clean Book text", async () => {
    const chunks = await bookChunks(source, { countTokens, places });
    // the marker in the first Chunk is longer than the Front matter: by its marked span the Chunk would be body
    expect(places.frontMatterEnd).toBe(contents.length);
    expect(chunks.map(({ matterKind }) => matterKind).slice(0, 3)).toEqual(["front", "body", "body"]);
  });

  it("gives a Chunk that is one marker the kind of the text it stands before", async () => {
    const lead = "The lamp room\n";
    const long = "The lamp room of the harbour light, seen from the stairs at dusk";
    const front = `Contents\n${"The stairs and the lamp room ..... 2\n".repeat(3)}`;
    const body = `${front}\f${lead}${`Figure 1. ${long}\n`}${"The keeper cleaned the glass twice a day. ".repeat(4)}\f`;
    const figures = [{ index: 0, page: 2, label: "1", caption: long }];
    const book: BookToCut = { text: body, converter: "pdftotext", figures, title: "T", authors: [] };
    const at = body.indexOf("Figure 1.");
    const chunks = await bookChunks(book, {
      countTokens: characters(100),
      places: { ...NO_PLACES, frontMatterEnd: at },
    });
    const kindsOfMarkers = chunks.filter(({ charStart, charEnd }) => charStart === charEnd);
    expect(kindsOfMarkers.map((chunk) => [chunk.charStart, chunk.matterKind])).toEqual([[at, "body"]]);
  });

  it("decides no border and no embedded text", async () => {
    const withOutline = await bookChunks(source, { countTokens, places });
    const without = await bookChunks(source, { countTokens, places: NO_PLACES });
    const indexed = (chunks: readonly Chunk[]) =>
      chunks.map(({ matterKind: _, ...chunk }) => ({ ...chunk, embedded: embeddedText(source, chunk.text) }));
    expect(indexed(withOutline)).toEqual(indexed(without));
    expect(withOutline).not.toEqual(without);
  });
});

describe("bookChunks: budget and language", () => {
  const plain = { converter: "raw", figures: [], title: "T", authors: [] } as const;

  it("leaves a Chunk 64 tokens however long the title is", async () => {
    const source: BookToCut = { ...plain, text: "x".repeat(200) };
    const chunks = await bookChunks(source, { countTokens: characters(-300), places: NO_PLACES });
    expect(markedSpans(chunks)).toEqual([
      [0, 64],
      [64, 128],
      [128, 192],
      [192, 200],
    ]);
  });

  it("ends sentences by the rules of the Book's language", async () => {
    // a Greek question ends with a semicolon, which ends no sentence elsewhere
    const text = `Ποιος άναψε το φως του λιμανιού απόψε; Ο φύλακας ανέβηκε τη σκάλα πριν από την ομίχλη`;
    const firstOf = async (language?: string) => {
      const chunks = await bookChunks({ ...plain, text, language }, { countTokens: characters(64), places: NO_PLACES });
      return chunks[0]?.text;
    };
    expect(await firstOf("el")).toBe("Ποιος άναψε το φως του λιμανιού απόψε; ");
    expect(await firstOf()).toBe("Ποιος άναψε το φως του λιμανιού απόψε; Ο φύλακας ανέβηκε τη ");
  });

  it("has no Chunk for a text of white space", async () => {
    expect(await bookChunks({ ...plain, text: " \n\n " }, { countTokens: countWords, places: NO_PLACES })).toEqual([]);
  });
});

describe("embeddedText", () => {
  it("puts title and authors before the text, and the Chunk does not hold them", async () => {
    const book = { title: "The harbour light", authors: ["Nell Farrow", "Ivo Marsh"] };
    expect(embeddedText(book, "The lamp was lit.")).toBe(
      "[The harbour light › Nell Farrow, Ivo Marsh]\nThe lamp was lit.",
    );
    const source: BookToCut = { ...book, text: "The lamp was lit.", converter: "raw", figures: [] };
    const chunks = await bookChunks(source, { countTokens: countWords, places: NO_PLACES });
    expect(chunks).toEqual([
      {
        text: "The lamp was lit.",
        cleanText: "The lamp was lit.",
        charStart: 0,
        charEnd: 17,
        marked: { start: 0, end: 17 },
        matterKind: "body",
      },
    ]);
  });
});
