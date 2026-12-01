// Field edit rules (#278, decided on #286): one pure step from a Write call's Field edits to the
// values Calibre stores, or one refusal, run before anything is read, so a Preview shows and a
// Confirmation signs what will be written. Built-in Fields only: custom columns need the Library.
import type { Result } from "../kernel/result.js";
import type { FieldEdits } from "./book-update.js";

/** Why a call's Field edits cannot be written as given: the same refusal in both update tools. */
export type FieldRefusal =
  | { code: "invalid_input"; reason: "comma_in_tag"; tags: string[] }
  | { code: "invalid_input"; reason: "ampersand_in_author"; authors: string[] }
  | { code: "invalid_input"; reason: "malformed_pubdate"; value: string }
  | { code: "invalid_input"; reason: "rating_off_half_step"; value: number };

/** The Field edits in the form Calibre stores them, or why the call is refused. */
export function normaliseFieldEdits(edits: FieldEdits): Result<FieldEdits, FieldRefusal> {
  throw new Error(`not implemented: normaliseFieldEdits ${Object.keys(edits).join(",")}`);
}

/** What the model reads for a refused Field edit, and what to pass instead. */
export function describeFieldRefusal(refusal: FieldRefusal): string {
  throw new Error(`not implemented: describeFieldRefusal ${refusal.reason}`);
}
