// Why a Confirmation did not apply, as the model reads it: one text for every Write tool that asks for
// a Confirmation (#289), so each refusal leads to the same next step, a new Preview. Pure.
import { quotedName } from "../library/named-searches.js";
import type { ConfirmationRefused, FolderSize } from "./confirmation.js";
import { bookCount } from "./report-lines.js";

/** How a refused Confirmation names the call: its tool, what it did not do and its parameters. */
export interface RefusedCall {
  /** The tool's name, for the new Preview. */
  tool: string;
  /** The verb of "Nothing was …": what the refused call did not do. */
  undone: string;
  /** What other_call says differs from the Preview, in the tool's parameters. */
  callParams: string;
}

/** Why a Confirmation did not apply, and the one next step: a new Preview. */
export function describeConfirmationRefused(error: ConfirmationRefused, call: RefusedCall): string {
  return `${causeOf(error, call)} Nothing was ${call.undone}. Call ${call.tool} without confirmation for a new Preview, and show it to the user again.`;
}

function causeOf(error: ConfirmationRefused, call: RefusedCall): string {
  switch (error.reason) {
    case "unreadable":
      return `The confirmation is not one this server issued for ${call.tool}, or it was altered.`;
    case "expired":
      return "The confirmation has expired.";
    case "other_call":
      return `The confirmation is for ${call.callParams} than this call names.`;
    case "books_changed":
      return error.found ? searchChanged(error.found) : booksChanged(error);
    case "folder_changed":
      return folderChanged(error.previewed, error.now);
    case "definition_changed":
      return error.now === "gone"
        ? `${quotedName(error.name)} is no longer in the Library.`
        : `${quotedName(error.name)} was given another expression since the Preview.`;
  }
}

/** What a folder's Confirmation can name: its file count and size at the Preview and now. */
function folderChanged(previewed: FolderSize, now: FolderSize): string {
  return (
    `The folder changed since the Preview: it held ${previewed.files} ebook files of ${previewed.bytes} bytes, ` +
    `and now holds ${now.files} of ${now.bytes} bytes.`
  );
}

/** The Books a Preview listed that are no longer as it showed them. */
function booksChanged({ changed, gone }: { changed: number[]; gone: number[] }): string {
  const parts = [
    ...(changed.length > 0 ? [`Books changed since the Preview: ${changed.join(", ")}.`] : []),
    ...(gone.length > 0 ? [`Books no longer in the Library: ${gone.join(", ")}.`] : []),
  ];
  return parts.join(" ");
}

/** What a search's digest can name: how many Books it found then and now. */
function searchChanged({ previewed, now }: { previewed: number; now: number }): string {
  const books = bookCount(now);
  if (previewed === now) {
    return `The query still finds ${books}, but since the Preview one of them changed, or another Book took one's place.`;
  }
  return `The query now finds ${books}; the Preview found ${previewed}.`;
}
