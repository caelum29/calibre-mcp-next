// Guards of the golden set and its corpus: the counts the Baselines were frozen on, every label, and the
// hash that ties the queries to the Baselines.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { normaliseText, ruleSetsFor } from "../../../src/domain/book-text/normalise.js";
import { detectChapters } from "../../../src/domain/outline/chapters.js";
import { leadingFrontMatter } from "../../../src/domain/outline/structure/front-matter.js";
import { frontMatterEnd } from "../../domain/outline/front-matter-end.js";
import { goldenSetHash, loadCorpus, loadQueries } from "./golden-set.js";

const HERE = import.meta.dirname;
const QUERIES = readFileSync(join(HERE, "queries.json"), "utf8");
const books = loadCorpus(HERE);
const queries = loadQueries(HERE, books);
const window = z.object({ queryCount: z.object({ min: z.number(), max: z.number() }) });
const traps = z.object({ queryIds: z.array(z.string()) });
const thresholds = z
  .object({ figureCaption: window, figureNegative: window, backMatterTrap: traps, headingFrontMatter: traps })
  .parse(JSON.parse(readFileSync(join(HERE, "thresholds.json"), "utf8")));

describe("the retrieval corpus", () => {
  it("holds 34 Books, six of them with figures", () => {
    expect(books).toHaveLength(34);
    expect(books.filter((b) => b.figures.length > 0).map((b) => b.bookId)).toEqual([103, 105, 106, 108, 112, 113]);
  });

  it("is text that normalisation leaves as it is, so the labelled offsets hold", () => {
    const changed = books.filter((b) => normaliseText(b.text, ruleSetsFor("raw")).map.edits.length > 0);
    expect(changed.map((b) => b.bookId)).toEqual([]);
  });

  // Book 117 must keep testing the leading front matter rule: were the chapter detector to find the
  // boundary on its own, the front matter queries would stop measuring that rule.
  it("keeps Book 117 one whose front matter only the leading rule finds", () => {
    const text = books.find((b) => b.bookId === 117)?.text ?? "";
    const lead = leadingFrontMatter(text);
    expect(lead.end).toBeGreaterThan(0);
    expect(detectChapters(text).chapters[0]?.startChar ?? 0).toBe(0);
    expect(frontMatterEnd(text)).toBe(lead.end);
  });
});

describe("the golden set", () => {
  it("holds 113 queries with unique ids, 35 with Russian involved", () => {
    expect(queries).toHaveLength(113);
    expect(new Set(queries.map((q) => q.id)).size).toBe(113);
    expect(queries.filter((q) => q.ru === true)).toHaveLength(35);
  });

  it("asks 80 queries over the Library, 21 inside one Book and 12 for Figures", () => {
    const text = queries.filter((q) => q.target !== "figures");
    expect(text.filter((q) => q.scope === "library")).toHaveLength(80);
    expect(text.filter((q) => q.scope === "book")).toHaveLength(21);
    expect(queries.filter((q) => q.target === "figures")).toHaveLength(12);
  });

  it("keeps as many figure queries and trap queries as thresholds.json declares", () => {
    const captions = queries.filter((q) => q.kind === "figure-caption" && q.diagnostic !== true);
    expect(captions.length).toBeGreaterThanOrEqual(thresholds.figureCaption.queryCount.min);
    expect(captions.length).toBeLessThanOrEqual(thresholds.figureCaption.queryCount.max);
    expect(captions.filter((q) => q.ru === true).length).toBeGreaterThanOrEqual(2);
    const negatives = queries.filter((q) => q.kind === "figure-negative");
    expect(negatives.length).toBeGreaterThanOrEqual(thresholds.figureNegative.queryCount.min);
    expect(negatives.length).toBeLessThanOrEqual(thresholds.figureNegative.queryCount.max);
    const ids = new Set(queries.map((q) => q.id));
    const trapIds = [...thresholds.backMatterTrap.queryIds, ...thresholds.headingFrontMatter.queryIds];
    expect(trapIds.filter((id) => !ids.has(id))).toEqual([]);
  });

  it("refuses a label that drifted from its fixture", () => {
    const drifted = books.map((b) => (b.bookId === 101 ? { ...b, text: `x${"\n".repeat(400)}${b.text}` } : b));
    expect(() => loadQueries(HERE, drifted)).toThrow(/spb-01: the span 379-799 of Book 101 no longer holds/);
  });
});

const golden = z.array(z.looseObject({ relevant: z.array(z.unknown()) }));

/** `queriesJson` with the first label of the first query swapped for Book 999. */
const withEditedLabel = (queriesJson: string) =>
  JSON.stringify(golden.parse(JSON.parse(queriesJson)).map((q, i) => (i === 0 ? { ...q, relevant: [999] } : q)));

describe("goldenSetHash", () => {
  it("is a sha256 of the golden set", () => {
    expect(goldenSetHash(QUERIES)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("changes when one relevance label changes", () => {
    expect(goldenSetHash(withEditedLabel(QUERIES))).not.toBe(goldenSetHash(QUERIES));
  });

  it("changes when a query is added", () => {
    const qs = golden.parse(JSON.parse(QUERIES));
    expect(goldenSetHash(JSON.stringify([...qs, qs[0]]))).not.toBe(goldenSetHash(QUERIES));
  });

  it("ignores formatting (a reformat is not a golden-set change)", () => {
    expect(goldenSetHash(JSON.stringify(JSON.parse(QUERIES)))).toBe(goldenSetHash(QUERIES));
  });
});
