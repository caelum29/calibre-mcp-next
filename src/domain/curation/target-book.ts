// The Target Book a Duplicate group recommends (GLOSSARY: Target Book; Spec #483 Q5): most Formats,
// then a checksum-valid ISBN, then more filled Fields, then having Annotations, then the lower id, with
// the rule that decided, so the model can say why. Pure.
import type { BookSummaryRecord } from "../book/book.js";
import { isValidIsbn } from "../book/isbn.js";
import { hasRealAuthor } from "./authors.js";
import { TARGET_RULES, type TargetRule } from "./duplicate-run.js";

/** The recommended Target Book of a group and the rule that decided it. */
export interface TargetChoice {
  targetId: number;
  rule: TargetRule;
}

const filled = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

/**
 * How many Fields a human can set are filled: real authors, publisher, publication date, series,
 * rating, tags, languages, identifiers and each custom column a value can be written to (a
 * composite column's value is computed, so it never counts).
 */
export function filledFields(book: BookSummaryRecord): number {
  const builtIn = [
    hasRealAuthor(book.authors),
    filled(book.publisher),
    filled(book.published),
    filled(book.series),
    book.rating > 0,
    filled(book.tags),
    filled(book.languages),
    Object.keys(book.identifiers).length > 0,
  ];
  const custom = book.customFields.map((field) => field.datatype !== "composite" && filled(field.value));
  return [...builtIn, ...custom].filter(Boolean).length;
}

/** Each rule's score, higher is better, in TARGET_RULES order: the lower id scores higher. */
function scores(book: BookSummaryRecord, annotations: number): Record<TargetRule, number> {
  return {
    formats: book.formats?.length ?? 0,
    isbn: isValidIsbn(book.identifiers["isbn"] ?? "") ? 1 : 0,
    fields: filledFields(book),
    // having any counts, not how many
    annotations: annotations > 0 ? 1 : 0,
    lowest_id: -book.id,
  };
}

/** The first rule on which `a` and `b` differ, and by how much; undefined when they tie on all. */
function firstDifference(
  a: Record<TargetRule, number>,
  b: Record<TargetRule, number>,
): [TargetRule, number] | undefined {
  for (const rule of TARGET_RULES) if (a[rule] !== b[rule]) return [rule, a[rule] - b[rule]];
  return undefined;
}

/**
 * The Target Book of a group of two or more Books, and the rule that put it ahead of the runner-up;
 * `annotations` counts each Book's, none when they were not read.
 */
export function targetOf(
  books: readonly BookSummaryRecord[],
  annotations: ReadonlyMap<number, number> = new Map(),
): TargetChoice {
  const ranked = books
    .map((book) => ({ book, score: scores(book, annotations.get(book.id) ?? 0) }))
    .toSorted((x, y) => -(firstDifference(x.score, y.score)?.[1] ?? 0));
  const [winner, runnerUp] = ranked;
  if (winner === undefined) throw new Error("a Duplicate group has two or more Books");
  const rule = runnerUp === undefined ? undefined : firstDifference(winner.score, runnerUp.score)?.[0];
  return { targetId: winner.book.id, rule: rule ?? "lowest_id" };
}
