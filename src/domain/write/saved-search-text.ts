// The text of a calibre_manage_saved_searches result (#499): the list, what a save stored, the in-band
// Preview of a removal and the form the human answers, the removal, and each failure with its next call.
// Every fact of structuredContent is in it too (ADR-0010); a name or an expression over 200 characters
// is fenced (#478), but never cut, since the user may need it whole to save it again. Pure.
import { fenceLongValues, isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { sentExpressionLine } from "../book/sent-expression.js";
import { oneLine } from "../kernel/one-line.js";
import type { NamedReferences } from "../library/named-search-references.js";
import { namesOfKind, quotedName } from "../library/named-searches.js";
import type { RefusedCall } from "./confirmation-text.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";
import type { SavedSearchInvalid } from "./saved-search-change.js";
import {
  MAX_COUNTED,
  type ListedSavedSearch,
  type SavedSearchCreated,
  type SavedSearchDeclined,
  type SavedSearchList,
  type SavedSearchPreview,
  type SavedSearchRemoved,
  type SavedSearchReplaced,
  type SavedSearchReport,
  type SavedSearchUnconfirmed,
} from "./saved-search-report.js";

const TOOL = "calibre_manage_saved_searches";

/** How a refused Confirmation names the call. */
export const SAVED_SEARCH_CALL: RefusedCall = {
  tool: TOOL,
  undone: "removed",
  callParams: "another name or Library",
};

/** How a result shows a name and an expression: as they are, or a long one in the result's fence. */
interface Show {
  name: (name: string) => string;
  expression: (expression: string) => string;
}

function showing(fenceLong: FenceLongValue): Show {
  return {
    name: (name) => (isLongValue(name) ? fenceLong(name) : `"${oneLine(name)}"`),
    expression: (expression) => (isLongValue(expression) ? fenceLong(expression) : oneLine(expression)),
  };
}

/** The report as text; `wrap` fences each long name and expression, which the legend then explains. */
export function formatSavedSearches(report: SavedSearchReport, wrap: WrapMetadata): string {
  let fenced = false;
  const show = showing(
    fenceLongValues((text) => {
      fenced = true;
      return wrap(text);
    }),
  );
  const [first = "", ...rest] = linesOf(report, show);
  return [first, ...(fenced ? [UNTRUSTED_FENCE_LEGEND] : []), ...rest].join("\n");
}

function linesOf(report: SavedSearchReport, show: Show): string[] {
  switch (report.outcome) {
    case "listed":
      return listLines(report, show);
    case "created":
    case "replaced":
      return savedLines(report, show);
    case "preview":
      return previewLines(report, show);
    case "removed":
      return removedLines(report, show);
    case "declined":
      return [declinedLine(report, show)];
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
  const { libraryId, name, expression, askedExpression, bookCount: count, hints = [] } = saved;
  const what = saved.outcome === "created" ? "created." : `replaced, was: ${show.expression(saved.previousExpression)}`;
  const lines = [
    `The Saved search ${show.name(name)} of Library ${libraryId} is ${what}`,
    `It holds the expression ${show.expression(expression)}`,
    `It finds ${bookCount(count)}${count === 0 ? " now: check the expression, unless that is what the user expects" : ""}.`,
  ];
  // The rewritten form is stored too, so the line says both (ADR-0042).
  if (askedExpression !== undefined) lines.push(sentExpressionLine(askedExpression, expression, "Stored and"));
  lines.push(...hints, `Use it in any search expression as ${termOf(name, show)}`);
  if (saved.confirmedByReRead) lines.push("Calibre's answer was lost; a read afterwards found it stored.");
  if (saved.outcome === "created" && saved.restartCalibre) lines.push(RESTART);
  return lines;
}

/** Seen on Calibre 9.21: after it, every read of the Library's Categories is a 500 until a restart (#810). */
const RESTART =
  "This is the Library's first Saved search, and until Calibre restarts it cannot list the Library's tags, series or " +
  "other Categories (calibre_list_category_items fails). Tell the user to restart Calibre.";

/** How an expression names it; a long name is in the fence, so the form stands beside it. */
const termOf = (name: string, show: Show): string =>
  isLongValue(name) ? `search:"=Name", with the name ${show.name(name)}` : `search:"=${oneLine(name)}"`;

/** The in-band Preview: what would go, what names it, and how to apply it once the user says yes. */
function previewLines(preview: SavedSearchPreview, show: Show): string[] {
  return [
    `This is a preview, nothing removed yet. Remove the Saved search ${show.name(preview.name)} of Library ${preview.libraryId}.`,
    ...effectLines(preview, show),
    `Show this to the user. Only after the user says yes, call ${TOOL} again with action remove, the same name and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}; if the Saved search is changed by then, nothing is removed.`,
  ];
}

/** The form message the human answers. */
export function formatSavedSearchQuestion(preview: SavedSearchPreview): string {
  // the human reads the form unfenced
  const show = showing((value) => value);
  return [
    `Remove the Saved search ${show.name(preview.name)} of Library ${preview.libraryId}?`,
    ...effectLines(preview, show),
  ].join("\n");
}

function effectLines({ expression, references }: SavedSearchPreview, show: Show): string[] {
  return [
    `Its expression: ${show.expression(expression)}`,
    ...referenceLines(references, show),
    "No Book changes. Calibre keeps no copy: to bring it back, save the expression again under the same name.",
  ];
}

function referenceLines({ savedSearches, virtualLibraries }: NamedReferences, show: Show): string[] {
  const kinds = [
    { label: "Saved searches", names: savedSearches },
    { label: "Virtual libraries", names: virtualLibraries },
  ].filter(({ names }) => names.length > 0);
  if (kinds.length === 0) return ["No other Saved search or Virtual library names it in its expression."];
  return [
    "These name it in their expression, so Calibre can no longer run them without it:",
    ...kinds.map(({ label, names }) => `- ${label}: ${names.map(show.name).join(", ")}`),
  ];
}

function removedLines({ libraryId, name, expression, confirmedByReRead }: SavedSearchRemoved, show: Show): string[] {
  return [
    `The Saved search ${show.name(name)} of Library ${libraryId} is removed.`,
    `Its expression was ${show.expression(expression)}`,
    ...(confirmedByReRead ? ["Calibre's answer was lost; a read afterwards no longer found it."] : []),
  ];
}

const declinedLine = ({ libraryId, name }: SavedSearchDeclined, show: Show): string =>
  `The user declined: the Saved search ${show.name(name)} of Library ${libraryId} stays as it was. Do not call again unless the user asks.`;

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
export function describeSavedSearchUnconfirmed({ action, name, url, status }: SavedSearchUnconfirmed): string {
  const answer = status === undefined ? "sent no answer" : `answered HTTP ${status}`;
  return `The Content Server at ${url} ${answer} to the ${action} of the Saved search ${quotedName(name)}, and a read afterwards did not find it done. Check it by calling ${TOOL} with action list before calling again.`;
}
