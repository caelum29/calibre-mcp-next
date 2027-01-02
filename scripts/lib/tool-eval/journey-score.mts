// The scorer of the journey cases (#975): a run passes when a tool result of it holds what the case
// asks for; a case's runs sum up to its passes and its median calls and characters. Pure.
import { characters, type AccuracyScore } from "./accuracy-score.mjs";
import type { CaseTags, JsonObject, JsonValue } from "./case.mjs";
import { isObject } from "./case-shape.mjs";
import type { ExpectedFigure, JourneyCase } from "./journey-case.mjs";
import type { RecordedCall } from "./score.mjs";

/** One tool result of a run, as the model was shown it. */
export interface JourneyResult {
  tool: string;
  text: string;
  isError: boolean;
  structured?: JsonObject | undefined;
}

/** What one run gives the scorer. */
export interface PlayedJourney {
  calls: readonly RecordedCall[];
  results: readonly JourneyResult[];
}

/** One run's scores; `failure` says what the agent did instead. */
export type JourneyScore = AccuracyScore;

/** One case over its runs: `success` when most runs passed, calls and characters as medians. */
export interface JourneyCaseScore {
  caseId: string;
  tags: CaseTags;
  budget: number;
  passes: number;
  runs: number;
  success: boolean;
  calls: number;
  characters: number;
  overBudget: boolean;
  /** One line per failed run. */
  failures: string[];
}

const FIGURES_TOOL = "calibre_get_figures";

/** A figure number as one form: a Book prints "2.2" and the tool also takes "2-2". */
const numberForm = (label: string): string => label.trim().replaceAll(/[-–]/g, ".");

/** One image a calibre_get_figures result holds: a Figure, or a whole page (no label). */
interface Returned {
  book: JsonValue | undefined;
  label: string | null;
  page: JsonValue | undefined;
}

/** What the run's calibre_get_figures results hold. */
function returnedBy(results: readonly JourneyResult[]): Returned[] {
  return results.flatMap(({ tool, isError, structured }) => {
    const figures = tool === FIGURES_TOOL && !isError ? structured?.["figures"] : undefined;
    if (!Array.isArray(figures)) return [];
    return figures.filter(isObject).map((figure) => {
      const { book_id: book, label, page } = figure;
      return { book, label: typeof label === "string" ? numberForm(label) : null, page };
    });
  });
}

/** Whether `returned` is what the case asks: a named Figure, or a named page shown whole. */
function answers(expected: ExpectedFigure, { book, label, page }: Returned): boolean {
  if (book !== expected.book) return false;
  if (label !== null) return expected.labels.map(numberForm).includes(label);
  return typeof page === "number" && expected.pages.includes(page);
}

/** The calls in order, a repeated one counted: what the agent did. */
function callList(calls: readonly RecordedCall[]): string {
  const names = calls.map(({ tool }) => tool);
  const groups = names.flatMap((tool, at) => {
    if (names[at - 1] === tool) return [];
    const length = names.slice(at).findIndex((next) => next !== tool);
    const times = length === -1 ? names.length - at : length;
    return [times === 1 ? tool : `${tool} ×${times}`];
  });
  return groups.length === 0 ? "none" : groups.join(", ");
}

/** Why the run did not pass, or undefined when it did. */
function failureOf(evalCase: JourneyCase, { calls, results }: PlayedJourney): string | undefined {
  const returned = returnedBy(results);
  if (returned.some((figure) => answers(evalCase.expect, figure))) return undefined;
  const did = `(calls: ${callList(calls)})`;
  if (!calls.some((call) => call.tool === FIGURES_TOOL)) return `no ${FIGURES_TOOL} call ${did}`;
  // a call in the turn that reached the cap has no result: it did not run
  if (!results.some((result) => result.tool === FIGURES_TOOL)) return `${FIGURES_TOOL} was not run ${did}`;
  if (returned.length === 0) return `${FIGURES_TOOL} returned nothing ${did}`;
  const shown = returned.map(({ book, label, page }) =>
    label === null ? `Book ${String(book)} page ${String(page)}` : `Book ${String(book)} Figure ${label}`,
  );
  return `${FIGURES_TOOL} returned ${shown.join("; ")} ${did}`;
}

/** Scores one run. Going over the budget shows in the calls and does not fail it (#855, Q2). */
export function scoreJourney(evalCase: JourneyCase, played: PlayedJourney): JourneyScore {
  const failure = failureOf(evalCase, played);
  return {
    caseId: evalCase.id,
    tags: evalCase.tags,
    success: failure === undefined,
    calls: played.calls.length,
    characters: characters(played.results.map(({ text }) => text)),
    ...(failure !== undefined && { failure }),
  };
}

/** The middle value; the mean of the two middle ones for an even count. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length / 2;
  return ((sorted[Math.floor(half)] ?? 0) + (sorted[Math.ceil(half) - 1] ?? 0)) / 2;
}

/** Sums up a case's runs. */
export function summarizeRuns(evalCase: JourneyCase, runs: readonly JourneyScore[]): JourneyCaseScore {
  const passes = runs.filter((run) => run.success).length;
  const calls = median(runs.map((run) => run.calls));
  return {
    caseId: evalCase.id,
    tags: evalCase.tags,
    budget: evalCase.expect.budget,
    passes,
    runs: runs.length,
    success: passes * 2 > runs.length,
    calls,
    characters: median(runs.map((run) => run.characters)),
    overBudget: calls > evalCase.expect.budget,
    failures: runs.flatMap((run, at) => (run.failure === undefined ? [] : [`run ${at + 1}: ${run.failure}`])),
  };
}
