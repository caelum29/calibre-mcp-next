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

const idList = (ids: readonly number[]): string => ids.join(", ");

/** Why a Confirmation did not apply, and the one next step: a new Preview. */
export function describeConfirmationRefused(error: ConfirmationRefused, call: ConfirmedCall): string {
  return `${causeOf(error, call)} Nothing was ${call.undone}. Call ${call.tool} without confirmation for a new Preview, and show it to the user again.`;
}

function causeOf(error: ConfirmationRefused, call: ConfirmedCall): string {
  switch (error.reason) {
    case "unreadable":
      return `The confirmation is not one this server issued for ${call.tool}, or it was altered.`;
    case "expired":
      return "The confirmation has expired.";
    case "other_call":
      return `The confirmation is for ${call.callParams} than this call names.`;
    case "books_changed":
      return error.found ? searchChanged(error.found) : booksChanged(error);
  }
}

/** The Books a Preview listed that are no longer as it showed them. */
function booksChanged({ changed, gone }: { changed: number[]; gone: number[] }): string {
  const parts = [
    ...(changed.length > 0 ? [`Books changed since the Preview: ${idList(changed)}.`] : []),
    ...(gone.length > 0 ? [`Books no longer in the Library: ${idList(gone)}.`] : []),
  ];
  return parts.join(" ");
}

/** What a search's digest can name: how many Books it found then and now. */
function searchChanged({ previewed, now }: { previewed: number; now: number }): string {
  const books = `${now} Book${now === 1 ? "" : "s"}`;
  if (previewed === now) {
    return `The query still finds ${books}, but since the Preview one of them changed, or another Book took one's place.`;
  }
  return `The query now finds ${books}; the Preview found ${previewed}.`;
}
