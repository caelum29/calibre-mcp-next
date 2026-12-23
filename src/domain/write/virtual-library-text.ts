// The text of a calibre_manage_virtual_libraries result (#500): the list, what a save stored, a rename with
// what still uses the old name, the Preview of a removal and the form the human answers
// (definition-text.ts), and each failure with its next call. Every fact of structuredContent is in it too
// (ADR-0010). Pure.
import { oneLine } from "../kernel/one-line.js";
import { namesOfKind, quotedName } from "../library/named-searches.js";
import type { RefusedCall } from "./confirmation-text.js";
import {
  declinedLine,
  fencedLines,
  namedReferenceLines,
  previewLines,
  removalQuestion,
  removedLines,
  storedLines,
  termOf,
  unconfirmedText,
  type DefinitionKind,
  type Show,
} from "./definition-text.js";
import type { DefinitionPreview } from "./definition-report.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";
import type { VirtualLibraryInvalid } from "./virtual-library-change.js";
import type {
  ListedVirtualLibrary,
  VirtualLibraryList,
  VirtualLibraryRenamed,
  VirtualLibraryReport,
  VirtualLibraryUnconfirmed,
} from "./virtual-library-report.js";

const TOOL = "calibre_manage_virtual_libraries";

const KIND: DefinitionKind = { noun: "Virtual library", tool: TOOL };

/** How a refused Confirmation names the call. */
export const VIRTUAL_LIBRARY_CALL: RefusedCall = {
  tool: TOOL,
  undone: "removed",
  callParams: "another name or Library",
};

/** How an expression names it. */
const term = (name: string, show: Show): string => termOf(name, show, (one) => `vl:"${one}"`);

/** The report as text; `wrap` fences each long name and expression, which the legend then explains. */
export function formatVirtualLibraries(report: VirtualLibraryReport, wrap: WrapMetadata): string {
  return fencedLines(wrap, (show) => linesOf(report, show));
}

/** The form message the human answers. */
export const formatVirtualLibraryQuestion = (preview: DefinitionPreview): string => removalQuestion(preview, KIND);

function linesOf(report: VirtualLibraryReport, show: Show): string[] {
  switch (report.outcome) {
    case "listed":
      return listLines(report, show);
    case "created":
    case "replaced": {
      const use = `Pick its Books with ${term(report.name, show)} in any search expression.`;
      return storedLines(report, show, { noun: KIND.noun, use });
    }
    case "renamed":
      return renamedLines(report, show);
    case "preview":
      return previewLines(report, show, KIND);
    case "removed":
      return removedLines(report, show, KIND);
    case "declined":
      return [declinedLine(report, show, KIND)];
  }
}

function listLines({ libraryId, virtualLibraries }: VirtualLibraryList, show: Show): string[] {
  const count = virtualLibraries.length;
  if (count === 0) {
    return [`Library ${libraryId} has no Virtual libraries. To make one, pass action save, a name and an expression.`];
  }
  const lines = [
    `Library ${libraryId} has ${count} Virtual librar${count === 1 ? "y" : "ies"} (listed):`,
    ...virtualLibraries.map((one) => `- ${show.name(one.name)}, ${countOf(one)}: ${show.expression(one.expression)}`),
  ];
  if (virtualLibraries.some((one) => one.bookCount === "unknown")) {
    lines.push("Calibre cannot run an expression whose count is unknown: save it again under the same name to fix it.");
  }
  return lines;
}

const countOf = ({ bookCount: count }: ListedVirtualLibrary): string =>
  typeof count === "number" ? bookCount(count) : `Book count ${count}`;

/** A rename: the new name, and what Calibre can no longer run because it still names the old one. */
function renamedLines(renamed: VirtualLibraryRenamed, show: Show): string[] {
  const { libraryId, name, newName, expression, references } = renamed;
  const named = namedReferenceLines(references, show);
  return [
    `The Virtual library ${show.name(name)} of Library ${libraryId} is renamed to ${show.name(newName)}.`,
    `Its expression: ${show.expression(expression)}`,
    `Pick its Books with ${term(newName, show)} in any search expression.`,
    ...(named.length === 0
      ? ["No Saved search or Virtual library names the old name in its expression."]
      : [
          `These still name ${term(name, show)} in their expression, so Calibre can no longer run them. Save each again with ${term(newName, show)}:`,
          ...named,
        ]),
    ...(renamed.confirmedByReRead ? ["Calibre's answer was lost; a read afterwards found it renamed."] : []),
  ];
}

/** Why a call was refused before anything was written, and the next call. */
export function describeVirtualLibraryInvalid(error: VirtualLibraryInvalid): string {
  switch (error.reason) {
    case "unknown_action":
      return `action ${quotedName(error.action)} is not one this tool has: pass list, save, rename or remove.`;
    case "new_name_outside_rename":
      return "new_name is taken only by action rename. To give a Virtual library another expression, pass action save with its name.";
    case "no_new_name":
      return "new_name is missing: action rename needs the name the Virtual library is to get.";
    case "no_name":
      return `name is missing: action ${error.action} needs the name of the Virtual library.`;
    case "no_expression":
      return "expression is missing: action save needs the search expression to store. To see the one a Virtual library has, pass action list.";
    case "quote_in_name":
      return `The name '${oneLine(error.name)}' holds a ", which no expression can write inside vl:"Name", so the Virtual library could not be used. Pass a name without it.`;
    case "star_name":
      return `The name ${quotedName(error.name)} starts with *, which marks a temporary Virtual library of Calibre's window. Pass a name that starts with another character.`;
    case "names_itself":
      return `The expression names the Virtual library ${quotedName(error.name)} itself, or another Saved search or Virtual library that leads back to it, which Calibre cannot run. Write out what that name stands for instead (action list shows it).`;
    case "unknown_name":
      return `The Library has no Virtual library ${quotedName(error.name)}. ${namesOfKind("virtualLibraries", error.names)}`;
    case "name_taken":
      return `The Library already has a Virtual library ${quotedName(error.name)}. ${namesOfKind("virtualLibraries", error.names)} Pass another new_name.`;
  }
}

/** A write of unknown outcome: the read afterwards did not find it done, or failed. */
export const describeVirtualLibraryUnconfirmed = (error: VirtualLibraryUnconfirmed): string =>
  unconfirmedText(error, KIND);
