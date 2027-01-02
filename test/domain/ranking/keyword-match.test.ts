// The keyword half's MATCH rendered from the plan (calibre-mcp #651): stems matched once and in the stemmed
// columns only, a stem in more than half of the Chunks left out, its identifier forms gone with it. The
// stems are data here, written down from the Old server's Language packs.
import { describe, expect, it } from "vitest";
import {
  identifiersOf,
  keywordMatch as matchOf,
  type StemmedQuery,
  wordMatches,
} from "../../../src/domain/ranking/keyword-match.js";
import type { KeywordColumn, TermStats } from "../../../src/domain/ranking/keyword-plan.js";

/** Words whose stem is not the word itself. */
const STEMS: Record<string, string[]> = {
  does: ["doe"],
  relation: ["relat"],
  runtime: ["runtim"],
  работает: ["работа"],
};

const wordsOf = (text: string) =>
  Array.from(text.matchAll(/[\p{L}\p{N}_]+/gu), ({ index, 0: word }) => ({
    index,
    length: word.length,
    stems: STEMS[word.toLowerCase()] ?? [word.toLowerCase()],
  }));

const stemmed = (text: string): StemmedQuery => ({
  text,
  words: wordsOf(text),
  identifiers: identifiersOf(text).map((raw) => ({ raw, stems: wordsOf(raw).flatMap(({ stems }) => stems) })),
});

const keywordMatch = (query: string, terms?: TermStats) => matchOf(stemmed(query), terms);

/** body_stem document frequencies over 1000 chunks; unlisted stems are rare (1 chunk). */
function stats(df: Record<string, number>): TermStats {
  return {
    totalDocs: 1000,
    docFreq: (term: string, column: KeywordColumn) => (column === "body_stem" ? (df[term] ?? 1) : 0),
  };
}

describe("identifiersOf", () => {
  it.each([
    [".net is-a v2.0", [".net", "is-a", "v2.0"]],
    ["streams in node.js.", ["node.js"]],
    ["and node.js...", ["node.js"]],
    ["C# and c# again", ["c#"]],
    ["snake_case camelCase v2", []],
    ["+++ ... -- #", []],
  ])("%s → %j", (query, identifiers) => {
    expect(identifiersOf(query)).toEqual(identifiers);
  });
});

describe("keywordMatch (#651)", () => {
  it("prunes a stem in more than half of the chunks", () => {
    expect(keywordMatch("how does the raft consensus work", stats({ the: 780 }))).toEqual({
      match: '{body_stem book_meta} : ("how" OR "doe" OR "raft" OR "consensus" OR "work")',
      dropped: [{ term: "the", reason: "too-common" }],
    });
  });

  it("keeps a stem at exactly half of the chunks", () => {
    expect(keywordMatch("the raft", stats({ the: 500 })).match).toBe('{body_stem book_meta} : ("the" OR "raft")');
  });

  it("sends a repeated stem once", () => {
    expect(keywordMatch("C# and c# again", stats({}))).toEqual({
      match: '{body_stem book_meta} : ("c" OR "and" OR "again") OR "c#" OR "c#."',
      dropped: [{ term: "c", reason: "duplicate" }],
    });
  });

  it("drops an identifier whose stems are all pruned", () => {
    expect(keywordMatch("is-a relation", stats({ is: 900, a: 950 }))).toEqual({
      match: '{body_stem book_meta} : ("relat")',
      dropped: [
        { term: "is", reason: "too-common" },
        { term: "a", reason: "too-common" },
        { term: "is-a", reason: "too-common" },
      ],
    });
  });

  it("keeps an identifier when only some of its stems are pruned", () => {
    expect(keywordMatch("the node.js runtime", stats({ the: 900 })).match).toBe(
      '{body_stem book_meta} : ("node" OR "js" OR "runtim") OR "node.js" OR "node.js."',
    );
  });

  it("keeps an identifier with one pruned stem and one that is not", () => {
    expect(keywordMatch("is-a relation", stats({ is: 900 })).match).toBe(
      '{body_stem book_meta} : ("a" OR "relat") OR "is-a" OR "is-a."',
    );
  });

  it("keeps an identifier that has no stems of its own", () => {
    const query = { ...stemmed("the raft"), identifiers: [{ raw: "c++", stems: [] }] };
    expect(matchOf(query, stats({ the: 900 })).match).toBe('{body_stem book_meta} : ("raft") OR "c++" OR "c++."');
  });

  it("keeps the rarest stem when every stem is too common", () => {
    expect(keywordMatch("the and", stats({ the: 900, and: 800 }))).toEqual({
      match: '{body_stem book_meta} : ("and")',
      dropped: [{ term: "the", reason: "too-common" }],
    });
  });

  it("never prunes a one-word query", () => {
    expect(keywordMatch("the", stats({ the: 900 }))).toEqual({ match: '{body_stem book_meta} : ("the")', dropped: [] });
  });

  it("never prunes a word inside a quoted span", () => {
    expect(keywordMatch('"the" matrix', stats({ the: 900 }))).toEqual({
      match: '{body_stem book_meta} : ("the" OR "matrix")',
      dropped: [],
    });
  });

  it("prunes a common word between two quoted spans", () => {
    expect(keywordMatch('"raft log" the "paxos"', stats({ the: 900 })).match).toBe(
      '{body_stem book_meta} : ("raft" OR "log" OR "paxos")',
    );
  });

  // std::move: the index keeps no `:`, so the words are two terms. Inside Russian prose nothing is
  // pruned at these shares.
  it("keeps std and move as terms inside cyrillic prose", () => {
    expect(keywordMatch("как работает std::move в C++", stats({ в: 120, как: 110 }))).toEqual({
      match: '{body_stem book_meta} : ("как" OR "работа" OR "std" OR "move" OR "в" OR "c") OR "c++" OR "c++."',
      dropped: [],
    });
  });

  it("keeps std and move when a stop word beside them is pruned", () => {
    expect(keywordMatch("use std::move for the buffer", stats({ use: 576, the: 780, for: 700 }))).toEqual({
      match: '{body_stem book_meta} : ("std" OR "move" OR "buffer")',
      dropped: [
        { term: "use", reason: "too-common" },
        { term: "for", reason: "too-common" },
        { term: "the", reason: "too-common" },
      ],
    });
  });

  it("returns null for a query without searchable tokens", () => {
    expect(keywordMatch("+++ ... -- #", stats({}))).toEqual({ match: null, dropped: [] });
  });

  it("renders every stem as it comes without term statistics", () => {
    expect(keywordMatch("C# and c# again")).toEqual({ match: '"c" OR "and" OR "c" OR "again" OR "c#" OR "c#."' });
    expect(keywordMatch("+++")).toEqual({ match: null });
  });

  it("plans each stem of a word of two languages on its own, and protects only the first in a quoted span", () => {
    const query = { text: '"мови" raft', words: [{ index: 1, length: 4, stems: ["мов", "мови"] }], identifiers: [] };
    const raft = { index: 7, length: 4, stems: ["raft"] };
    const words = [...query.words, raft];
    expect(matchOf({ ...query, words }, stats({ мов: 900, мови: 900 }))).toEqual({
      match: '{body_stem book_meta} : ("мов" OR "raft")',
      dropped: [{ term: "мови", reason: "too-common" }],
    });
  });

  it("doubles a quote inside a term, so that no term ends the FTS5 string", () => {
    const query = { text: "x", words: [{ index: 0, length: 1, stems: ['a"b'] }], identifiers: [] };
    expect(matchOf(query).match).toBe('"a""b"');
  });
});

describe("wordMatches", () => {
  it("gives each word once, in the stemmed columns, and then each identifier as the raw column holds it", () => {
    expect(wordMatches(stemmed("Does C++ the does"))).toEqual([
      { word: "does", match: '{body_stem book_meta} : ("doe")' },
      { word: "c", match: '{body_stem book_meta} : ("c")' },
      { word: "the", match: '{body_stem book_meta} : ("the")' },
      { word: "c++", match: '"c++" OR "c++."' },
    ]);
  });

  it("matches a word of two languages by either stem", () => {
    const words = [{ index: 0, length: 4, stems: ["мов", "мови"] }];
    expect(wordMatches({ text: "мови", words, identifiers: [] })).toEqual([
      { word: "мови", match: '{body_stem book_meta} : ("мов" OR "мови")' },
    ]);
  });

  it("gives nothing for a query without words", () => {
    expect(wordMatches(stemmed("+++"))).toEqual([]);
  });
});
