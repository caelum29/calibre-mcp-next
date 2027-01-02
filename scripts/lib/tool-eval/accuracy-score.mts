// The query-accuracy eval's scorer (#469): three numbers per case and no combined score: success
// (the agent's answer holds exactly the expected Book set), tool calls, and the characters of every
// tool result's text. Two runs compare lexicographically on them. Pure: no model, no server.
import type { AccuracyCase } from "./accuracy-case.mjs";
import type { CaseTags } from "./case.mjs";
import type { RecordedCall } from "./score.mjs";

/** A Book set read live, or why it could not be. */
export type BookSet = { ok: true; books: number[] } | { ok: false; error: string };

/** What one case's run gives the scorer. */
export interface PlayedSearch {
  calls: readonly RecordedCall[];
  /** The text of every tool result the model was shown. */
  results: readonly string[];
  expected: BookSet;
  /** The Book set of the case's answer call re-run live; undefined when the model made none. */
  answer: BookSet | undefined;
}

/** One case's three scores. */
export interface AccuracyScore {
  caseId: string;
  tags: CaseTags;
  success: boolean;
  calls: number;
  characters: number;
  /** Why it did not succeed. */
  failure?: string | undefined;
}

/** What two runs (or two cases) compare on. */
export interface Ranked {
  succeeded: number;
  calls: number;
  characters: number;
}

/** A run's sums. */
export interface AccuracyTotals extends Ranked {
  total: number;
}

/** The tool whose last call is the case's answer. */
export function answerTool(evalCase: AccuracyCase): string {
  return evalCase.expect.kind === "passages" ? "calibre_search_full_text" : "calibre_find_books";
}

/** The last call of the case's answer tool, which the runner re-runs live. */
export function answerCall(evalCase: AccuracyCase, calls: readonly RecordedCall[]): RecordedCall | undefined {
  const tool = answerTool(evalCase);
  return calls.findLast((call) => call.tool === tool);
}

const ids = (books: readonly number[]): string =>
  books.length === 0 ? "none" : [...books].sort((a, b) => a - b).join(", ");

/** Why the answer does not hold the expected Books, or undefined when it does. */
function mismatch(evalCase: AccuracyCase, expected: readonly number[], answer: readonly number[]): string | undefined {
  const missing = expected.filter((id) => !answer.includes(id));
  // a passage task asks for the expected Books among the hits; others may come with them
  const extra = evalCase.expect.kind === "passages" ? [] : answer.filter((id) => !expected.includes(id));
  if (missing.length === 0 && extra.length === 0) return undefined;
  const parts = [
    ...(missing.length > 0 ? [`missing ${ids(missing)}`] : []),
    ...(extra.length > 0 ? [`extra ${ids(extra)}`] : []),
  ];
  return `${evalCase.expect.kind === "passages" ? "hits" : "answer"} ${ids(answer)}: ${parts.join(", ")}`;
}

/** Why the case did not succeed, or undefined when it did. */
function failureOf(evalCase: AccuracyCase, played: PlayedSearch): string | undefined {
  const { expected, answer } = played;
  const { expect } = evalCase;
  if (!expected.ok) return `reference ${expect.kind === "reference" ? expect.reference : ""} failed: ${expected.error}`;
  if (answer === undefined) return `no ${answerTool(evalCase)} call`;
  if (!answer.ok) return `the last ${answerTool(evalCase)} call failed: ${answer.error}`;
  return mismatch(evalCase, expected.books, answer.books);
}

/** The characters of `texts`, as the scores count them: code points, so a character outside the BMP is one, not two UTF-16 units. */
export const characters = (texts: readonly string[]): number =>
  texts.reduce((sum, text) => sum + Array.from(text).length, 0);

/** Scores one case. */
export function scoreAccuracy(evalCase: AccuracyCase, played: PlayedSearch): AccuracyScore {
  const failure = failureOf(evalCase, played);
  return {
    caseId: evalCase.id,
    tags: evalCase.tags,
    success: failure === undefined,
    calls: played.calls.length,
    characters: characters(played.results),
    ...(failure !== undefined && { failure }),
  };
}

/** The sums of a run's scores. */
export function accuracyTotals(
  scores: readonly Pick<AccuracyScore, "success" | "calls" | "characters">[],
): AccuracyTotals {
  return {
    succeeded: scores.filter((score) => score.success).length,
    total: scores.length,
    calls: scores.reduce((sum, score) => sum + score.calls, 0),
    characters: scores.reduce((sum, score) => sum + score.characters, 0),
  };
}

/** Below 0 when `a` ranks first: more successes, then fewer calls, then fewer characters. */
export function compareAccuracy(a: Ranked, b: Ranked): number {
  return b.succeeded - a.succeeded || a.calls - b.calls || a.characters - b.characters;
}
