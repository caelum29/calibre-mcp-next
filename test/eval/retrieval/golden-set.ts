// Loads the retrieval corpus and the Golden queries, and refuses a label that drifted from its fixture
// text or figure inventory: a drifted label would silently re-define what a right answer is.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

import type { CorpusBook, CorpusFigure } from "./ranking.js";

const spanLabel = z.object({
  bookId: z.number(),
  charStart: z.number(),
  charEnd: z.number(),
  /** Text that must stand inside the span. */
  marker: z.string(),
});
const figureLabel = z.object({ bookId: z.number(), figIndex: z.number(), captionContains: z.string() });

const goldenQuery = z.object({
  id: z.string(),
  kind: z.string(),
  scope: z.enum(["library", "book"]),
  target: z.enum(["text", "figures"]).optional(),
  bookId: z.number().optional(),
  query: z.string(),
  /** Russian is involved: in the query or in the Book it looks for. */
  ru: z.boolean().optional(),
  diagnostic: z.boolean().optional(),
  /** Book ids for a query over the Library, spans inside a Book, Figures; empty for a negative. */
  relevant: z.array(z.union([z.number(), spanLabel, figureLabel])),
});

/** One labelled query of the golden set. */
export type GoldenQuery = z.infer<typeof goldenQuery>;
type Label = GoldenQuery["relevant"][number];

const corpusEntry = z.object({
  bookId: z.number(),
  file: z.string(),
  title: z.string(),
  authors: z.array(z.string()),
  language: z.string(),
  figures: z.string().optional(),
});
const corpusManifest = z.object({ books: z.array(corpusEntry) });

const inventory = z.object({
  entries: z.array(
    z.object({
      index: z.number(),
      page: z.number(),
      captioned: z.boolean(),
      label: z.string(),
      caption: z.string(),
    }),
  ),
});

const readParsed = <T>(dir: string, file: string, schema: z.ZodType<T>): T =>
  schema.parse(JSON.parse(readFileSync(join(dir, file), "utf8")));

function figuresOf(dir: string, entry: z.infer<typeof corpusEntry>): CorpusFigure[] {
  if (entry.figures === undefined) return [];
  const { entries } = readParsed(dir, join("corpus", entry.figures), inventory);
  // the Baseline was frozen with every marker on page 1, which decides the first Chunk of these Books
  if (entries.some((figure) => figure.page !== 1)) {
    throw new Error(`Book ${entry.bookId}: a Figure of the corpus is not on page 1`);
  }
  return entries;
}

/** The corpus Books of `dir`, in the order of corpus.json. */
export function loadCorpus(dir: string): CorpusBook[] {
  const { books } = readParsed(dir, "corpus.json", corpusManifest);
  return books.map((entry) => ({
    bookId: entry.bookId,
    title: entry.title,
    authors: entry.authors,
    language: entry.language,
    text: readFileSync(join(dir, "corpus", entry.file), "utf8"),
    figures: figuresOf(dir, entry),
  }));
}

function labelProblem(label: Label, books: readonly CorpusBook[]): string | undefined {
  const bookId = typeof label === "number" ? label : label.bookId;
  const book = books.find((candidate) => candidate.bookId === bookId);
  if (book === undefined) return `labels Book ${bookId}, which is not in the corpus`;
  if (typeof label === "number") return undefined;
  if ("figIndex" in label) {
    const figure = book.figures.find((candidate) => candidate.index === label.figIndex);
    if (figure?.caption.includes(label.captionContains)) return undefined;
    return `Book ${bookId} has no Figure ${label.figIndex} captioned "${label.captionContains}"`;
  }
  if (book.text.slice(label.charStart, label.charEnd).includes(label.marker)) return undefined;
  return `the span ${label.charStart}-${label.charEnd} of Book ${bookId} no longer holds "${label.marker}"`;
}

/** The Golden queries of `dir`, each label checked against the corpus. */
export function loadQueries(dir: string, books: readonly CorpusBook[]): GoldenQuery[] {
  const queries = readParsed(dir, "queries.json", z.array(goldenQuery));
  for (const query of queries) {
    const problem = query.relevant.map((label) => labelProblem(label, books)).find((found) => found !== undefined);
    if (problem !== undefined) throw new Error(`${query.id}: ${problem}`);
  }
  return queries;
}

/** `sha256:<hex>` of the golden set parsed and re-serialised: a reformat keeps it, a changed label moves it. */
export function goldenSetHash(queriesJson: string): string {
  const canonical = JSON.stringify(JSON.parse(queriesJson));
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}
