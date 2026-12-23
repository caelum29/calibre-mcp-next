// The text of a calibre_manage_saved_searches result (#499): the list, what a save stored, the Preview of a
// removal and the form the human answers (definition-text.ts), and each failure with its next call. Every
// fact of structuredContent is in it too (ADR-0010). Pure.
import { oneLine } from "../kernel/one-line.js";
import { namesOfKind, quotedName } from "../library/named-searches.js";
import type { RefusedCall } from "./confirmation-text.js";
import {
  declinedLine,
  fencedLines,
  previewLines,
  removalQuestion,
  removedLines,
  storedLines,
  termOf,
  unconfirmedText,
  type DefinitionKind,
  type Show,
} from "./definition-text.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";
import type { SavedSearchInvalid } from "./saved-search-change.js";
import {
  MAX_COUNTED,
  type ListedSavedSearch,
  type SavedSearchCreated,
  type SavedSearchList,
  type SavedSearchPreview,
  type SavedSearchReplaced,
  type SavedSearchReport,
  type SavedSearchUnconfirmed,
} from "./saved-search-report.js";

const TOOL = "calibre_manage_saved_searches";

const KIND: DefinitionKind = { noun: "Saved search", tool: TOOL };

/** How a refused Confirmation names the call. */
export const SAVED_SEARCH_CALL: RefusedCall = {
  tool: TOOL,
  undone: "removed",
  callParams: "another name or Library",
};

/** The report as text; `wrap` fences each long name and expression, which the legend then explains. */
export function formatSavedSearches(report: SavedSearchReport, wrap: WrapMetadata): string {
  return fencedLines(wrap, (show) => linesOf(report, show));
}

/** The form message the human answers. */
export const formatSavedSearchQuestion = (preview: SavedSearchPreview): string => removalQuestion(preview, KIND);

function linesOf(report: SavedSearchReport, show: Show): string[] {
  switch (report.outcome) {
    case "listed":
      return listLines(report, show);
    case "created":
    case "replaced":
      return savedLines(report, show);
    case "preview":
      return previewLines(report, show, KIND);
    case "removed":
      return removedLines(report, show, KIND);
    case "declined":
      return [declinedLine(report, show, KIND)];
  }
}

function listLines({ libraryId, savedSearches }: SavedSearchList, show: Show): string[] {
  const count = savedSearches.length;
  if (count === 0) {
    return [`Library ${libraryId} has no Saved searches. To make one, pass action save, a name and an expression.`];
  }
  const lines = [
    `Library ${libraryId} has ${count} Saved search${count === 1 ? "" : "es"} (listed):`,
    ...savedSearches.map((one) => `- ${show.name(one.name)}, ${countOf(one)}: ${show.expression(one.expression)}`),
  ];
  if (count > MAX_COUNTED) {
    lines.push(
      `Only the first ${MAX_COUNTED} are counted. To count another, call calibre_find_books with its expression and limit 0.`,
    );
  }
  if (savedSearches.some((one) => one.countError === "invalid_query")) {
    lines.push("Calibre cannot run an expression marked invalid_query: save it again under the same name to fix it.");
  }
  return lines;
}

function countOf({ bookCount: count, countError }: ListedSavedSearch): string {
  if (typeof count === "number") return bookCount(count);
  return count === "uncounted" ? count : `Book count unknown (${countError})`;
}

/** What a save stored, how many Books it finds, and what to do about either. */
function savedLines(saved: SavedSearchCreated | SavedSearchReplaced, show: Show): string[] {
  const use = `Use it in any search expression as ${termOf(saved.name, show, (name) => `search:"=${name}"`)}`;
  const lines = storedLines(saved, show, { noun: KIND.noun, use });
  if (saved.outcome === "created" && saved.restartCalibre) lines.push(RESTART);
  return lines;
}

/** Seen on Calibre 9.21: after it, every read of the Library's Categories is a 500 until a restart (#810). */
const RESTART =
  "This is the Library's first Saved search, and until Calibre restarts it cannot list the Library's tags, series or " +
  "other Categories (calibre_list_category_items fails). Tell the user to restart Calibre.";

/** The Content Server has no command for it; Calibre's own window does (its Tag browser, in 9.21). */
const NO_RENAME =
  "Over the Content Server, Calibre cannot rename a Saved search. Do not save it under another name and remove this " +
  "one instead: every expression that names it would stop working. The user can rename it in Calibre's Tag browser.";

/** Why a call was refused before anything was written, and the next call. */
export function describeSavedSearchInvalid(error: SavedSearchInvalid): string {
  switch (error.reason) {
    case "unknown_action":
      return `action ${quotedName(error.action)} is not one this tool has: pass list, save or remove. ${NO_RENAME}`;
    case "new_name":
      return `new_name is not taken here. ${NO_RENAME}`;
    case "no_name":
      return `name is missing: action ${error.action} needs the name of the Saved search.`;
    case "no_expression":
      return "expression is missing: action save needs the search expression to store. To see the one a Saved search has, pass action list.";
    case "quote_in_name":
      return `The name '${oneLine(error.name)}' holds a ", which no expression can write inside search:"=Name", so the Saved search could not be used. Pass a name without it.`;
    case "names_itself":
      return `The expression names the Saved search ${quotedName(error.name)} itself, or another Saved search or Virtual library that leads back to it, which Calibre cannot run. Write out what that name stands for instead (action list shows it).`;
    case "unknown_name":
      return `The Library has no Saved search ${quotedName(error.name)}. ${namesOfKind("savedSearches", error.names)}`;
  }
}

/** A write of unknown outcome: the read afterwards did not find it done, or failed. */
export const describeSavedSearchUnconfirmed = (error: SavedSearchUnconfirmed): string => unconfirmedText(error, KIND);
