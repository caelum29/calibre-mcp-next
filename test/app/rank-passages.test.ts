// The ranking use-case over an Index in memory, with the hash embedder, which knows words and no meaning: which
// Passages it answers for one Book and for several, and what a rerank changes. The eval gate checks the order itself.
import { beforeEach, describe, expect, it } from "vitest";
import type { Embedder } from "../../src/app/ports/embedder.js";
import { rankPassages, type RankPassagesRequest } from "../../src/app/rank-passages.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import type { ModelError } from "../../src/domain/models/model-error.js";
import { MATTER_KINDS } from "../../src/domain/outline/matter-kind.js";
import { FakeReranker } from "../fakes/fake-reranker.js";
import { hashEmbedder } from "../fakes/hash-embedder.js";
import { indexedBook, memoryIndexStore, stemmer } from "../fakes/indexed-books.js";

const LIB = "Test_Lib";
const WHALE_OIL = "Whale oil burns bright in the lamp of the tower.";
const WICK = "The keeper trims the wick before dusk.";
const HARBOUR_LAMP = "A lamp marks the mouth of the harbour.";
const TIDE = "The tide turns twice in a day.";
const DOUGH = "Knead the dough for ten minutes.";

let index: ReturnType<typeof memoryIndexStore>;

beforeEach(() => {
  index = memoryIndexStore();
  const lights = { title: "Harbour Lights", authors: ["Ann Keeper", "Bo Ray"], year: 1987, format: "pdf" };
  index.replaceBook(LIB, indexedBook({ bookId: 1, ...lights, chunks: [WICK, WHALE_OIL] }));
  index.replaceBook(LIB, indexedBook({ bookId: 2, title: "Tides", year: null, chunks: [TIDE, HARBOUR_LAMP] }));
  index.replaceBook(LIB, indexedBook({ bookId: 3, title: "Bread", chunks: [DOUGH] }));
});

interface Models {
  reranker?: FakeReranker;
  embedder?: Embedder;
}

async function rank(request: Partial<RankPassagesRequest>, { reranker, embedder = hashEmbedder }: Models = {}) {
  const answer = await rankPassages(
    { index, embedder, stemmer, reranker },
    { libraryId: LIB, question: "whale oil lamp", books: "library", limit: 10, ...request },
  );
  if (!answer.ok) throw new Error("the ranking failed");
  return answer.value;
}

const excerpts = async (...args: Parameters<typeof rank>) =>
  (await rank(...args)).passages.map(({ passage }) => passage.excerpt);

describe("rankPassages over several Books", () => {
  it("answers the best Passage of each Book, with its Book, its place in the text and its Matter kind", async () => {
    const { passages } = await rank({});
    expect(passages.map(({ passage }) => passage)).toEqual([
      {
        bookId: 1,
        title: "Harbour Lights",
        authors: ["Ann Keeper", "Bo Ray"],
        year: 1987,
        format: "pdf",
        offset: WICK.length,
        excerpt: WHALE_OIL,
        matterKind: "body",
      },
      expect.objectContaining({ bookId: 2, year: null, offset: TIDE.length, excerpt: HARBOUR_LAMP }),
      expect.objectContaining({ bookId: 3, excerpt: DOUGH }),
    ]);
  });

  it("searches only the Books of the Selection, and none of an empty one", async () => {
    expect(await excerpts({ books: [3, 2] })).toEqual([HARBOUR_LAMP, DOUGH]);
    expect(await excerpts({ books: [] })).toEqual([]);
  });

  it("gives no more Passages than asked for", async () => {
    expect(await excerpts({ limit: 1 })).toEqual([WHALE_OIL]);
  });
});

/** A Chunk whose cosine with the question of `onAxis` is `cosine`. */
function chunk(text: string, cosine: number) {
  const vector = new Float32Array(hashEmbedder.description.dimension);
  vector[0] = cosine;
  vector[1] = Math.sqrt(1 - cosine * cosine);
  return { text, vector };
}
const onAxis: Embedder = { ...hashEmbedder, embedQuery: () => Promise.resolve(ok(chunk("", 1).vector)) };

describe("the two halves", () => {
  // the other Books of the Library hold no lens, so the word is not too common to search for
  const books = [4, 5, 6, 7, 8];

  beforeEach(() => {
    index.replaceBook(LIB, indexedBook({ bookId: 4, chunks: [chunk("The best vector.", 0.9)] }));
    index.replaceBook(LIB, indexedBook({ bookId: 5, chunks: [chunk("A lens, a lens, a lens.", 0.1)] }));
    index.replaceBook(LIB, indexedBook({ bookId: 7, chunks: [chunk("The third vector.", 0.5)] }));
    index.replaceBook(LIB, indexedBook({ bookId: 8, chunks: [chunk("The fourth vector.", 0.4)] }));
    const both = [chunk("The second vector.", 0.8), chunk("One lens stands among many other words here.", 0.2)];
    index.replaceBook(LIB, indexedBook({ bookId: 6, chunks: both }));
  });

  it("are read deeper than the limit, so that a Book second in both comes first", async () => {
    const { passages } = await rank({ question: "lens", books, limit: 1 }, { embedder: onAxis });
    expect(passages.map(({ passage }) => passage.bookId)).toEqual([6]);
  });

  it("give a Book one Passage, also when each half found another Chunk of it", async () => {
    const { passages } = await rank({ question: "lens", books, limit: 3 }, { embedder: onAxis });
    expect(passages.map(({ passage }) => [passage.bookId, passage.excerpt])).toEqual([
      [6, "The second vector."],
      [5, "A lens, a lens, a lens."],
      [4, "The best vector."],
    ]);
  });
});

describe("rankPassages over one Book", () => {
  it("ranks the Passages inside it", async () => {
    expect(await excerpts({ books: [1] })).toEqual([WHALE_OIL, WICK]);
  });
});

describe("the Matter kind", () => {
  it("is part of every Passage, in several Books and in one", async () => {
    MATTER_KINDS.forEach((matterKind, i) => {
      index.replaceBook(LIB, indexedBook({ bookId: 11 + i, chunks: [{ text: "a brass lens", matterKind }] }));
    });
    const chunks = MATTER_KINDS.map((matterKind) => ({ text: `a brass lens, ${matterKind}`, matterKind }));
    index.replaceBook(LIB, indexedBook({ bookId: 20, chunks }));

    const several = await rank({ question: "brass lens", books: MATTER_KINDS.map((_, i) => 11 + i) });
    const one = await rank({ question: "brass lens", books: [20] });
    expect(new Map(several.passages.map(({ passage }) => [passage.bookId, passage.matterKind]))).toEqual(
      new Map(MATTER_KINDS.map((kind, i) => [11 + i, kind])),
    );
    expect(one.passages.map(({ passage }) => passage.excerpt.split(", ")[1])).toEqual(
      one.passages.map(({ passage }) => passage.matterKind),
    );
    expect(one.passages).toHaveLength(MATTER_KINDS.length);
  });
});

const keeperFirst = (text: string): number => (text === WICK ? 0.9 : 0.4);

describe("the rerank", () => {
  it("orders the Passages by its scores and says that it ran", async () => {
    const reranker = new FakeReranker(keeperFirst);
    const { passages, reranked, lowConfidence } = await rank({ books: [1], question: "oil lamp" }, { reranker });
    expect(passages.map(({ passage }) => passage.excerpt)).toEqual([WICK, WHALE_OIL]);
    expect(passages.map(({ forEval }) => forEval.rerankScore)).toEqual([0.9, 0.4]);
    expect(reranked).toBe(true);
    // the cosines of the hash embedder lie below the floor that real ones are judged by
    expect(lowConfidence).toBe(true);
    expect(reranker.calls).toEqual([{ question: "oil lamp", texts: [WHALE_OIL, WICK] }]);
  });

  it("that is broken leaves the fused order, and the answer says that none ran", async () => {
    const reranker = new FakeReranker("broken");
    const answer = await rank({ books: [1] }, { reranker });
    expect(reranker.calls).toHaveLength(1);
    expect(answer.passages.map(({ passage }) => passage.excerpt)).toEqual([WHALE_OIL, WICK]);
    expect(answer.passages.map(({ forEval }) => forEval.rerankScore)).toEqual([undefined, undefined]);
    expect(answer.reranked).toBe(false);
  });

  it("is not asked when nothing was found", async () => {
    const reranker = new FakeReranker(keeperFirst);
    expect(await rank({ books: [] }, { reranker })).toEqual({ passages: [], reranked: false, lowConfidence: false });
    expect(reranker.calls).toEqual([]);
  });
});

describe("an Index that cannot be used", () => {
  const missing = { ok: false, error: { code: "index_missing", libraryId: LIB } } as const;
  const asked = { libraryId: LIB, question: "whale oil lamp", books: "library", limit: 10 } as const;

  it.each(["languages", "findByWords"] as const)("is the answer before the question is embedded [%s]", async (call) => {
    const embedder: Embedder = { ...hashEmbedder, embedQuery: () => Promise.reject(new Error("no model here")) };
    const broken = { ...index, [call]: () => missing };
    expect(await rankPassages({ index: broken, embedder, stemmer }, asked)).toEqual(missing);
  });

  it("is the answer also when only the search by vector meets it, and no rerank runs", async () => {
    const reranker = new FakeReranker(keeperFirst);
    const broken = { ...index, findByVector: () => missing };
    expect(await rankPassages({ index: broken, embedder: hashEmbedder, stemmer, reranker }, asked)).toEqual(missing);
    expect(reranker.calls).toEqual([]);
  });
});

describe("an embedder that fails", () => {
  it.each<ModelError>([
    { code: "models_missing", paths: ["/models/embedder/config.json"] },
    { code: "models_unusable", path: "/models/embedder", reason: "the model does not run" },
  ])("is the answer, and nothing is ranked by words alone [$code]", async (error) => {
    const embedder: Embedder = { ...hashEmbedder, embedQuery: () => Promise.resolve(err(error)) };
    const reranker = new FakeReranker(keeperFirst);
    const asked = { libraryId: LIB, question: "whale oil lamp", books: "library", limit: 10 } as const;
    expect(await rankPassages({ index, embedder, stemmer, reranker }, asked)).toEqual({ ok: false, error });
    expect(reranker.calls).toEqual([]);
  });
});

describe("what only the eval reads", () => {
  it("is the span in the text with markers, and the cosine of the vector half", async () => {
    const { passages, maxCosine } = await rank({ books: [1], question: WICK, limit: 1 });
    expect(passages[0]?.forEval).toEqual({ marked: { start: 0, end: WICK.length }, cosine: maxCosine });
    expect(maxCosine).toBeCloseTo(1, 6);
  });

  it("in keyword mode is no cosine, and the question is not embedded", async () => {
    const embedder: Embedder = { ...hashEmbedder, embedQuery: () => Promise.reject(new Error("no model here")) };
    const answer = await rank({ mode: "keyword" }, { embedder });
    // Bread has none of the words
    expect(answer.passages.map(({ passage }) => passage.bookId)).toEqual([1, 2]);
    expect([answer.maxCosine, answer.passages[0]?.forEval.cosine]).toEqual([undefined, undefined]);
  });

  it("in vector mode every Passage has a cosine, also of a Book without the words", async () => {
    const { passages } = await rank({ mode: "vector" });
    expect(passages.map(({ passage }) => passage.bookId)).toEqual([1, 2, 3]);
    expect(passages.every(({ forEval }) => forEval.cosine !== undefined)).toBe(true);
  });

  it("in vector mode without a reranker no more is read than the limit", async () => {
    const chunks = [
      { ...chunk("The nearest, in the back index.", 0.9), matterKind: "back_index" as const },
      chunk("The second, in the body.", 0.8),
    ];
    index.replaceBook(LIB, indexedBook({ bookId: 4, chunks }));
    const nearest = { mode: "vector", books: [4], limit: 1 } as const;
    expect(await excerpts(nearest, { embedder: onAxis })).toEqual(["The nearest, in the back index."]);
    // a rerank reads on, and body text goes first
    const reranker = new FakeReranker("broken");
    expect(await excerpts(nearest, { embedder: onAxis, reranker })).toEqual(["The second, in the body."]);
  });
});
