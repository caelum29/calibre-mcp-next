// A stub ranking for the gate's tests: it answers each question from the Baseline of the asked tier, and
// nothing until every Book of the corpus is indexed.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baselineFile } from "./gate.js";
import { loadCorpus, loadQueries, type GoldenQuery } from "./golden-set.js";
import { listKey } from "./list-diff.js";
import { hitOfKey, type Answer, type Connect, type Question } from "./ranking.js";
import type { BaselineList } from "./signal-diff.js";

/**
 * `baseline` answers every tier as frozen; `hash-only` has no models; `moved` swaps the first two hits of
 * one list of the hash tier; `reversed` answers every list backwards. The last four change one signal of one
 * list of the rerank-on tier and no list: `nudged` its cosine within the tolerance, `rescored` beyond it,
 * `unreranked` whether it was reranked, `confident` whether it is a weak match.
 */
export type StubVariant =
  | "baseline"
  | "hash-only"
  | "moved"
  | "reversed"
  | "nudged"
  | "rescored"
  | "unreranked"
  | "confident";

const HERE = import.meta.dirname;
const asks = (query: GoldenQuery, { query: text, bookId, figures }: Question): boolean =>
  query.query === text && query.bookId === bookId && (query.target === "figures") === figures;

function listOf(variant: StubVariant, list: string, retrieved: string[]): string[] {
  if (variant === "reversed") return retrieved.toReversed();
  const [first, second, ...rest] = retrieved;
  const moved = variant === "moved" && list === "hash/hybrid/sp-01";
  return moved && first !== undefined && second !== undefined ? [second, first, ...rest] : retrieved;
}

/** The signals a Baseline list was frozen with, with the variant's one change. */
function signalsOf(variant: StubVariant, list: string, row: BaselineList | undefined): Omit<Answer, "hits"> {
  const changed = list === "rerank-on/hybrid/neg-01" ? variant : "baseline";
  const shift = { nudged: 0.005, rescored: 0.02 };
  const by = changed === "nudged" || changed === "rescored" ? shift[changed] : 0;
  const cosine = row?.maxScore;
  return {
    ...(cosine === undefined ? null : { maxCosine: Number((cosine + by).toFixed(4)) }),
    reranked: changed !== "unreranked" && (row?.reranked ?? false),
    lowConfidence: changed !== "confident" && (row?.lowConfidence ?? row?.flagged ?? false),
  };
}

/** The stub ranking of each tier. */
export function stubConnect(variant: StubVariant): Connect {
  const books = loadCorpus(HERE);
  const queries = loadQueries(HERE, books);
  return (tier) => {
    if (variant === "hash-only" && tier !== "hash") return Promise.resolve({ missing: "the models are missing" });
    const file: unknown = JSON.parse(readFileSync(join(HERE, "baseline", `${tier}.json`), "utf8"));
    const lists = new Map(baselineFile.parse(file).perQuery.map((row) => [listKey(row.mode, row.id), row]));
    const indexed = new Set<number>();
    const ranking = {
      indexBook: (book: { bookId: number }) => {
        indexed.add(book.bookId);
        return Promise.resolve();
      },
      ask: (question: Question) => {
        const query = queries.find((candidate) => asks(candidate, question));
        const key = listKey(question.mode, query?.id ?? "");
        const row = lists.get(key);
        const retrieved = indexed.size === books.length ? (row?.retrieved ?? []) : [];
        const hits = listOf(variant, `${tier}/${key}`, retrieved).map(hitOfKey);
        return Promise.resolve({ hits, ...signalsOf(variant, `${tier}/${key}`, row) });
      },
    };
    return Promise.resolve({ ranking });
  };
}
