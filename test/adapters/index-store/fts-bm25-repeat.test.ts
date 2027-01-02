// The FTS5 behaviour that the keyword plan rests on, on the tables of a real Index: every phrase in an OR-ed MATCH adds
// its own bm25() term, and a bigram clause adds on top of its words. It is the only test that sees a changed `detail`:
// without positions every phrase query fails. Ported from the Old server's test/semantic/fts-bm25-repeat.test.ts.
import type { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WEIGHTED_BM25 } from "../../../src/adapters/index-store/sqlite/word-search.js";
import { type IndexFile, indexFile, LIB } from "./old-store.js";

let index: IndexFile;
let db: DatabaseSync;

const body = (t: string, i: number) => ({ body: t, charStart: i * 100, charEnd: i * 100 + t.length });

beforeAll(() => {
  index = indexFile();
  const s = index.store();
  s.replaceBook(LIB, { bookId: 1, title: "Zeta", authors: [] }, [
    body("alpha beta gamma delta", 0),
    body("alpha only here", 1),
    body("beta only here", 2),
    body("nothing relevant at all", 3),
    body("filler words for idf", 4),
  ]);
  s.close();
  db = index.raw({ readOnly: true });
});
afterAll(() => index.remove());

// score of the "alpha beta gamma delta" chunk under a MATCH
const scoreOf = (match: string): number =>
  Number(
    db
      .prepare(
        `SELECT ${WEIGHTED_BM25} AS s FROM chunk_fts JOIN chunk_texts c ON c.chunk_id = chunk_fts.rowid
         WHERE chunk_fts MATCH ? AND c.body = 'alpha beta gamma delta'`,
      )
      .get(match)?.s,
  );

describe("FTS5 bm25 over OR-ed phrases (calibre-mcp #651)", () => {
  it("a repeated phrase adds its bm25 term again", () => {
    const once = scoreOf('"alpha" OR "beta"');
    const twice = scoreOf('"alpha" OR "alpha" OR "beta"');
    const alpha = scoreOf('"alpha"');
    expect(alpha).toBeLessThan(0);
    expect(twice).toBeCloseTo(once + alpha, 9);
  });

  it("a bigram phrase clause on the stemmed column adds a term on top of its words", () => {
    const words = scoreOf('"alpha" OR "beta"');
    const bigram = scoreOf('{body_stem} : "alpha beta"');
    expect(bigram).toBeLessThan(0);
    expect(scoreOf('"alpha" OR "beta" OR {body_stem} : "alpha beta"')).toBeCloseTo(words + bigram, 9);
  });
});
