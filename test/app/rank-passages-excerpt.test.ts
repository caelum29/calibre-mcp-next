// What a Passage shows of its Chunk (ADR-0059), ported from the Old server's
// test/tools/semantic-search.snippet-window.test.ts on an invented Book: among several Books the part that holds the
// question's words, inside one Book all of it, and always words and offsets of the clean Book text.
import { describe, expect, it } from "vitest";
import { rankPassages, type RankPassagesRequest } from "../../src/app/rank-passages.js";
import { hashEmbedder } from "../fakes/hash-embedder.js";
import { indexedText, memoryIndexStore, stemmer, type TextInput } from "../fakes/indexed-books.js";

const LIB = "Test_Lib";
const ALL_MODES = ["hybrid", "vector", "keyword"] as const;

/** The first Passage of a Library that holds this one Book. */
async function top(book: Partial<TextInput> & { text: string }, request: Partial<RankPassagesRequest>) {
  const index = memoryIndexStore();
  index.replaceBook(
    LIB,
    await indexedText({ bookId: 7, title: "Notes", authors: ["Ann Author"], figures: [], ...book }),
  );
  const answer = await rankPassages(
    { index, embedder: hashEmbedder, stemmer },
    { libraryId: LIB, question: "", books: "library", limit: 5, ...request },
  );
  const first = answer.ok ? answer.value.passages[0] : undefined;
  if (first === undefined) throw new Error("no Passage was found");
  return { ...first.passage, marked: first.forEval.marked };
}

const HEAD =
  "The winter stores came by boat in the first week of October. Each crate was carried up the path by hand, " +
  "counted twice and written into the book that hangs beside the door. Flour and salt went to the cellar, rope " +
  "and paint to the shed. The boat could not wait for a second tide, so nobody sat down before it was gone. ";
const MATCH = "Keepers who had to choose a light compared the Argand burner with the Fresnel lens, and chose both.";
const TAIL =
  " After that the days were alike. Snow lay on the steps until March, and the path to the shed was dug out every " +
  "morning. Letters were read aloud at supper, the old ones too. When the wind stood in the east the smoke came " +
  "back down the chimney and the kitchen door was left open.";
const TEXT = HEAD.repeat(2) + MATCH + TAIL.repeat(3);

describe("the excerpt among several Books", () => {
  it.each(ALL_MODES)("starts at the sentence that holds the question's words [%s]", async (mode) => {
    // the quotes keep words that are in every Chunk of so small a Library
    const passage = await top({ text: TEXT }, { question: 'яку лампу обрати "Argand" "Fresnel"', mode });
    expect(passage.offset).toBe(TEXT.indexOf(MATCH));
    expect(passage.excerpt).toBe(`…${TEXT.slice(passage.offset, passage.offset + 800)}`);
    expect(passage.marked).toEqual({ start: 0, end: TEXT.length });
  });

  it("finds other forms of a Cyrillic word", async () => {
    const lead = "Взимку на острові тихо, і доглядач пише листи. Човен приходить раз на місяць. ";
    const match = "Старі маяки світили на китовому жирі.";
    const text = `${lead.repeat(5)}${match} ${lead.repeat(12)}`;
    const passage = await top({ text }, { question: 'чим світить "маяк"', mode: "keyword" });
    expect(passage.offset).toBe(text.indexOf(match));
  });

  it("is the whole Chunk when that is short, and its head when it has none of the words", async () => {
    const short = "The wick is trimmed at dusk.";
    expect(await top({ text: short }, { question: "wick" })).toMatchObject({ offset: 0, excerpt: short });
    const head = await top({ text: TEXT }, { question: "маяк", mode: "vector" });
    expect(head).toMatchObject({ offset: 0, excerpt: TEXT.slice(0, 800) });
  });

  it("starts at the first sentence of a Chunk that opens inside one and has none of the words", async () => {
    const text = `came by boat in October. ${TEXT}`;
    const passage = await top({ text }, { question: "маяк", mode: "vector" });
    expect(passage.offset).toBe(25);
    expect(passage.excerpt).toBe(`…${text.slice(25, 825)}`);
  });
});

describe("the excerpt inside one Book", () => {
  it("is the whole Chunk", async () => {
    const passage = await top({ text: TEXT }, { question: "Fresnel lens", books: [7] });
    expect(passage).toMatchObject({ offset: 0, excerpt: TEXT });
  });
});

describe("the excerpt of a Chunk that holds a Figure marker", () => {
  const caption = "Figure 1. The Fresnel lens in its brass frame";
  const figure = { index: 0, page: 1, label: "1", caption: "The Fresnel lens in its brass frame" };
  const text = `${HEAD}\n${caption}\n${TEXT}`;
  const marker = '[image #0: page 1, "Figure 1. The Fresnel lens in its brass frame"]\n';

  it.each([
    ["several Books", "library"],
    ["one Book", [7]],
  ] as const)("is clean Book text at its offset, among %s", async (_, books) => {
    const passage = await top({ text, figures: [figure] }, { question: "Argand burner", books });
    expect(passage.excerpt).not.toContain("[image");
    expect(text.slice(passage.offset).startsWith(passage.excerpt.replace(/^…/, ""))).toBe(true);
    // the span the eval compares counts the marker in
    expect(passage.marked).toEqual({ start: 0, end: text.length + marker.length });
  });

  it("starts at the match, where the marker before it would have moved it", async () => {
    const passage = await top({ text, figures: [figure] }, { question: "Argand burner" });
    expect(passage.offset).toBe(text.indexOf(MATCH));
  });
});
