// The scorer of the detail cases (#660): success is the final answer text holding every expected fact,
// plus tool calls, characters and the characters per tool name. Pure: no model, no server.
import type { DetailCase } from "./accuracy-case.mjs";
import type { AccuracyScore } from "./accuracy-score.mjs";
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

/** Scores one detail case. */
export function scoreDetail(_evalCase: DetailCase, _played: PlayedDetail): DetailScore {
  throw new Error("not implemented");
}
