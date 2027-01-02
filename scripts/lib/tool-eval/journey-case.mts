// The journey cases of the query-accuracy eval (#855): what an agent must get hold of within a call
// budget. Kind `figure`: the Figure or page a calibre_get_figures result must hold.
import type { CaseTags, JsonObject, JsonValue } from "./case.mjs";
import { isObject } from "./case-shape.mjs";

/** The Figure or page of one Book a case asks for: any of the labels or pages answers it. */
export interface ExpectedFigure {
  kind: "figure";
  book: number;
  /** Figure numbers as the Book prints them. */
  labels: string[];
  /** Pages of the PDF, shown whole. */
  pages: number[];
}

/** One journey request and what passes it. */
export interface JourneyCase {
  id: string;
  request: string;
  tags: CaseTags;
  expect: ExpectedFigure & { budget: number };
  /** The case file, relative to the repository. */
  file: string;
}

/** The one file that holds journey cases, and no other case. */
export const JOURNEY_FILE = "journeys.json";

const isWhole = (value: JsonValue | undefined): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

const isLabel = (value: JsonValue): value is string => typeof value === "string" && value.trim() !== "";

/** An optional list of `of`, empty when unset; a wrong shape is a problem. */
function listOf<T extends JsonValue>(
  value: JsonValue | undefined,
  of: (item: JsonValue) => item is T,
  fail: () => void,
): T[] {
  if (value === undefined) return [];
  if (Array.isArray(value) && value.length > 0 && value.every(of)) return value;
  fail();
  return [];
}

/** The `figure` of a journey case's `expect`, or its problems. */
export function readFigure(expect: JsonObject, problems: string[]): ExpectedFigure {
  const given = expect["figure"];
  const figure = isObject(given) ? given : {};
  const { book, labels, pages } = figure;
  if (!isWhole(book)) problems.push("expect.figure.book is not a Book id");
  if (labels === undefined && pages === undefined) problems.push("expect.figure needs labels or pages");
  return {
    kind: "figure",
    book: isWhole(book) ? book : 0,
    labels: listOf(labels, isLabel, () => problems.push("expect.figure.labels is not a list of figure numbers")),
    pages: listOf(pages, isWhole, () => problems.push("expect.figure.pages is not a list of page numbers")),
  };
}
