// The series_gaps Metadata check (#458): per series of a run, the whole numbers missing between its
// first and last one and the numbers two Books share. Ported from the Old server's quality checks. Pure.
import type { CheckedBook, MetadataIssue } from "../metadata-check.js";
import { adviceOnly, issueOf } from "./rule.js";

/** Most numbers a line names of each kind: a series numbered by date would fill the page. */
const SERIES_NUMBERS_NAMED = 20;

const OUTSIDE_THE_RUN = "This run checks only some Books, so a missing number may be a Book outside it.";

/** A Book that is in a series. */
type Volume = CheckedBook & { series: NonNullable<CheckedBook["series"]> };

const inSeries = (book: CheckedBook): book is Volume => book.series !== undefined;

/** The Books of each series, in the order given. */
function bySeries(books: readonly CheckedBook[]): Map<string, [Volume, ...Volume[]]> {
  const series = new Map<string, [Volume, ...Volume[]]>();
  for (const book of books.filter(inSeries)) {
    const volumes = series.get(book.series.name);
    if (volumes) volumes.push(book);
    else series.set(book.series.name, [book]);
  }
  return series;
}

/** Numbers as a line names them: the first ones, then how many more. */
function named(numbers: readonly number[], total: number): string {
  const rest = total - numbers.length;
  return `${numbers.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** The whole numbers missing between those of `ascending`: the first ones, and how many in all. */
function missingBetween(ascending: readonly number[]) {
  const first: number[] = [];
  let total = 0;
  for (const [at, next] of ascending.entries()) {
    const previous = ascending[at - 1] ?? next;
    total += Math.max(next - previous - 1, 0);
    // counted, not walked: one date used as a number would be millions of steps
    for (let n = previous + 1; n < next && first.length < SERIES_NUMBERS_NAMED; n++) first.push(n);
  }
  return { first, total };
}

/** What is wrong with the numbering of one series, or undefined when nothing is. */
function numberingProblem(volumes: readonly Volume[], narrowed: boolean): string | undefined {
  // fractions (1.5, a novella between two volumes) are neither missing nor duplicates
  const whole = volumes
    .flatMap(({ series }) => (Number.isInteger(series.index) ? [series.index] : []))
    .toSorted((a, b) => a - b);
  const shared = [...new Set(whole.filter((n, at) => n === whole[at - 1]))];
  const missing = missingBetween(whole);
  const problems = [
    ...(shared.length > 0 ? [`duplicate index ${named(shared.slice(0, SERIES_NUMBERS_NAMED), shared.length)}`] : []),
    ...(missing.total > 0 ? [`missing index ${named(missing.first, missing.total)}`] : []),
  ];
  if (problems.length === 0) return undefined;
  const warning = narrowed && missing.total > 0 ? ` ${OUTSIDE_THE_RUN}` : "";
  return `${problems.join("; ")}.${warning}`;
}

/** One issue per series with a numbering problem, on its first Book of `byId`, in Book id order. */
export function seriesGaps(byId: readonly CheckedBook[], narrowed: boolean): MetadataIssue[] {
  // the series come out in the order of their first Books, so in Book id order
  return [...bySeries(byId)].flatMap(([name, volumes]) => {
    const problem = numberingProblem(volumes, narrowed);
    if (problem === undefined) return [];
    return issueOf(volumes[0], "series_gaps", {
      severity: "info",
      message: `Series "${name}": ${problem}`,
      names: [name],
      fix: adviceOnly("Check the series_index of the series' Books, or add the missing volume."),
    });
  });
}
