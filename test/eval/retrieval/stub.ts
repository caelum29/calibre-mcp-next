// A stub ranking for the gate's tests: it answers each question from the Baseline of the asked tier, and
// nothing until every Book of the corpus is indexed.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import { loadCorpus, loadQueries, type GoldenQuery } from "./golden-set.js";
import type { Connect, Hit, Question } from "./ranking.js";

/**
 * `baseline` answers every tier as frozen; `hash-only` has no models; `moved` swaps the first two hits of
 * one list of the hash tier; `reversed` answers every list backwards.
 */
export type StubVariant = "baseline" | "hash-only" | "moved" | "reversed";

const HERE = import.meta.dirname;
const baselineFile = z.object({
  perQuery: z.array(z.object({ id: z.string(), mode: z.string(), retrieved: z.array(z.string()) })),
});

function hitOf(key: string): Hit {
  const span = /^@(\d+)-(\d+)$/.exec(key);
  if (span) return { start: Number(span[1]), end: Number(span[2]) };
  const figure = /^fig-(\d+)#(\d+)$/.exec(key);
  if (figure) return { bookId: Number(figure[1]), figure: Number(figure[2]) };
  return { bookId: Number(key) };
}

const asks = (query: GoldenQuery, { query: text, bookId, figures }: Question): boolean =>
  query.query === text && query.bookId === bookId && (query.target === "figures") === figures;

function listOf(variant: StubVariant, list: string, retrieved: string[]): string[] {
  if (variant === "reversed") return retrieved.toReversed();
  const [first, second, ...rest] = retrieved;
  const moved = variant === "moved" && list === "hash/hybrid/sp-01";
  return moved && first !== undefined && second !== undefined ? [second, first, ...rest] : retrieved;
}

/** The stub ranking of each tier. */
export function stubConnect(variant: StubVariant): Connect {
  const books = loadCorpus(HERE);
  const queries = loadQueries(HERE, books);
  return (tier) => {
    if (variant === "hash-only" && tier !== "hash") return Promise.resolve({ missing: "the models are missing" });
    const file: unknown = JSON.parse(readFileSync(join(HERE, "baseline", `${tier}.json`), "utf8"));
    const lists = new Map(baselineFile.parse(file).perQuery.map((row) => [`${row.mode}/${row.id}`, row.retrieved]));
    const indexed = new Set<number>();
    const ranking = {
      indexBook: (book: { bookId: number }) => {
        indexed.add(book.bookId);
        return Promise.resolve();
      },
      ask: (question: Question) => {
        const query = queries.find((candidate) => asks(candidate, question));
        const key = `${question.mode}/${query?.id}`;
        const retrieved = indexed.size === books.length ? (lists.get(key) ?? []) : [];
        return Promise.resolve(listOf(variant, `${tier}/${key}`, retrieved).map(hitOf));
      },
    };
    return Promise.resolve({ ranking });
  };
}
