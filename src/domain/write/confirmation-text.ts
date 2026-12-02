// Why a Confirmation did not apply, as the model reads it: one text for every Write tool that asks for
// a Confirmation (#289), so each refusal leads to the same next step, a new Preview. Pure.
import type { ConfirmationRefused } from "./confirmation.js";

/** What a refusal says of the tool that was called. */
export interface ConfirmedCall {
  /** The tool's name, for the new Preview. */
  tool: string;
  /** The verb of "Nothing was …": what the refused call did not do. */
  undone: string;
  /** What other_call says differs from the Preview, in the tool's parameters. */
  callParams: string;
}

/** Why a Confirmation did not apply, and the one next step: a new Preview. */
export function describeConfirmationRefused(error: ConfirmationRefused, call: ConfirmedCall): string {
  throw new Error(`not implemented: ${error.reason} of ${call.tool}`);
}
