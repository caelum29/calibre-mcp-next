// The scorer of the detail cases (#660): success is the final answer text holding every expected fact,
// plus tool calls, characters and the characters per tool name. Pure: no model, no server.
import type { DetailCase } from "./accuracy-case.mjs";
import { characters, type AccuracyScore } from "./accuracy-score.mjs";
import type { RecordedCall } from "./score.mjs";

/** The characters of one tool's results in a run. */
export interface ToolCharacters {
  tool: string;
  characters: number;
}

/** What one detail case's run gives the scorer. */
export interface PlayedDetail {
  calls: readonly RecordedCall[];
  /** Every tool result the model was shown, with the tool that gave it. */
  results: readonly { tool: string; text: string }[];
  /** The model's final answer text. */
  answer: string;
}

/** One detail case's scores: the Book-set cases' three, and the characters per tool. */
export interface DetailScore extends AccuracyScore {
  /** The characters per tool name, most characters first. */
  byTool: ToolCharacters[];
}

/** The per-tool sums of `entries`, most characters first, equal ones by name. */
function ranked(entries: Iterable<ToolCharacters>): ToolCharacters[] {
  const sums = new Map<string, number>();
  for (const { tool, characters: count } of entries) sums.set(tool, (sums.get(tool) ?? 0) + count);
  return [...sums]
    .map(([tool, count]) => ({ tool, characters: count }))
    .sort((a, b) => b.characters - a.characters || a.tool.localeCompare(b.tool));
}

/** The characters of every result, per tool name: what #479 needs to see which tool's result is large. */
const byTool = (results: PlayedDetail["results"]): ToolCharacters[] =>
  ranked(results.map(({ tool, text }) => ({ tool, characters: characters([text]) })));

/** The characters per tool name over several cases. */
export const totalByTool = (scores: readonly Pick<DetailScore, "byTool">[]): ToolCharacters[] =>
  ranked(scores.flatMap((score) => score.byTool));

/** Why the answer fails: no text, or the facts it lacks; undefined when it holds them all. */
function failureOf(evalCase: DetailCase, answer: string): string | undefined {
  const text = answer.trim().toLowerCase();
  if (text === "") return "no final answer text";
  const missing = evalCase.expect.facts.filter((fact) => !text.includes(fact.trim().toLowerCase()));
  return missing.length === 0 ? undefined : `missing ${missing.map((fact) => JSON.stringify(fact.trim())).join(", ")}`;
}

/** Scores one detail case. */
export function scoreDetail(evalCase: DetailCase, played: PlayedDetail): DetailScore {
  const failure = failureOf(evalCase, played.answer);
  return {
    caseId: evalCase.id,
    tags: evalCase.tags,
    success: failure === undefined,
    calls: played.calls.length,
    characters: characters(played.results.map(({ text }) => text)),
    byTool: byTool(played.results),
    ...(failure !== undefined && { failure }),
  };
}
