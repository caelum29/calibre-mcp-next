// What the results of a Saved search and a Virtual library call say alike (#499, #500): how a name and an
// expression are shown, a save, the in-band Preview of a removal and the form the human answers, the
// removal, the human's no and a write of unknown outcome. A name or an expression over 200 characters is
// fenced (#478), but never cut, since the user may need it whole to save it again. Pure.
import { fenceLongValues, isLongValue, type FenceLongValue } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND } from "../book-text/untrusted-fence.js";
import { sentExpressionLine } from "../book/sent-expression.js";
import { oneLine } from "../kernel/one-line.js";
import type { NamedReferences } from "../library/named-search-references.js";
import { quotedName } from "../library/named-searches.js";
import type { DefinitionDeclined, DefinitionPreview, DefinitionRemoved } from "./definition-report.js";
import { bookCount, type WrapMetadata } from "./report-lines.js";

/** What a text calls one kind, and the tool that writes it. */
export interface DefinitionKind {
  noun: "Saved search" | "Virtual library";
  tool: string;
}

/** How a result shows a name and an expression: as they are, or a long one in the result's fence. */
export interface Show {
  name: (name: string) => string;
  expression: (expression: string) => string;
}

function showing(fenceLong: FenceLongValue): Show {
  return {
    name: (name) => (isLongValue(name) ? fenceLong(name) : `"${oneLine(name)}"`),
    expression: (expression) => (isLongValue(expression) ? fenceLong(expression) : oneLine(expression)),
  };
}

/** A result's lines as text; `wrap` fences each long name and expression, which the legend then explains. */
export function fencedLines(wrap: WrapMetadata, linesOf: (show: Show) => string[]): string {
  let fenced = false;
  const show = showing(
    fenceLongValues((text) => {
      fenced = true;
      return wrap(text);
    }),
  );
  const [first = "", ...rest] = linesOf(show);
  return [first, ...(fenced ? [UNTRUSTED_FENCE_LEGEND] : []), ...rest].join("\n");
}

/** What a `save` stored, as either kind reports it. */
interface Stored {
  libraryId: string;
  name: string;
  expression: string;
  askedExpression?: string;
  bookCount: number;
  hints?: string[];
  confirmedByReRead: boolean;
  outcome: "created" | "replaced";
  previousExpression?: string;
}

/** What a save stored and how many Books it finds; `use` says how an expression names it. */
export function storedLines(saved: Stored, show: Show, { noun, use }: { noun: string; use: string }): string[] {
  const { libraryId, name, expression, askedExpression, bookCount: count, hints = [] } = saved;
  const { previousExpression: previous } = saved;
  const what = previous === undefined ? "created." : `replaced, was: ${show.expression(previous)}`;
  const lines = [
    `The ${noun} ${show.name(name)} of Library ${libraryId} is ${what}`,
    `It holds the expression ${show.expression(expression)}`,
    `It finds ${bookCount(count)}${count === 0 ? " now: check the expression, unless that is what the user expects" : ""}.`,
  ];
  // The rewritten form is stored too, so the line says both (ADR-0042).
  if (askedExpression !== undefined) lines.push(sentExpressionLine(askedExpression, expression, "Stored and"));
  lines.push(...hints, use);
  if (saved.confirmedByReRead) lines.push("Calibre's answer was lost; a read afterwards found it stored.");
  return lines;
}

/** How an expression names one, `form` being `search:"=…"` or `vl:"…"`; a long name is in the fence, so the form stands beside it. */
export const termOf = (name: string, show: Show, form: (name: string) => string): string =>
  isLongValue(name) ? `${form("Name")}, with the name ${show.name(name)}` : form(oneLine(name));

/** The Saved searches and Virtual libraries of `references`, one line per kind that has any. */
export function namedReferenceLines({ savedSearches, virtualLibraries }: NamedReferences, show: Show): string[] {
  const kinds = [
    { label: "Saved searches", names: savedSearches },
    { label: "Virtual libraries", names: virtualLibraries },
  ];
  return kinds.flatMap(({ label, names }) =>
    names.length === 0 ? [] : [`- ${label}: ${names.map(show.name).join(", ")}`],
  );
}

function effectLines({ expression, references }: DefinitionPreview, show: Show): string[] {
  const named = namedReferenceLines(references, show);
  return [
    `Its expression: ${show.expression(expression)}`,
    ...(named.length === 0
      ? ["No other Saved search or Virtual library names it in its expression."]
      : ["These name it in their expression, so Calibre can no longer run them without it:", ...named]),
    "No Book changes. Calibre keeps no copy: to bring it back, save the expression again under the same name.",
  ];
}

/** The in-band Preview: what would go, what names it, and how to apply it once the user says yes. */
export function previewLines(preview: DefinitionPreview, show: Show, { noun, tool }: DefinitionKind): string[] {
  return [
    `This is a preview, nothing removed yet. Remove the ${noun} ${show.name(preview.name)} of Library ${preview.libraryId}.`,
    ...effectLines(preview, show),
    `Show this to the user. Only after the user says yes, call ${tool} again with action remove, the same name and confirmation "${preview.confirmation}". It expires at ${preview.expiresAt}; if the ${noun} is changed by then, nothing is removed.`,
  ];
}

/** The form message the human answers. */
export function removalQuestion(preview: DefinitionPreview, { noun }: DefinitionKind): string {
  // the human reads the form unfenced
  const show = showing((value) => value);
  return [
    `Remove the ${noun} ${show.name(preview.name)} of Library ${preview.libraryId}?`,
    ...effectLines(preview, show),
  ].join("\n");
}

export function removedLines(
  { libraryId, name, expression, confirmedByReRead }: DefinitionRemoved,
  show: Show,
  { noun }: DefinitionKind,
): string[] {
  return [
    `The ${noun} ${show.name(name)} of Library ${libraryId} is removed.`,
    `Its expression was ${show.expression(expression)}`,
    ...(confirmedByReRead ? ["Calibre's answer was lost; a read afterwards no longer found it."] : []),
  ];
}

export const declinedLine = ({ libraryId, name }: DefinitionDeclined, show: Show, { noun }: DefinitionKind): string =>
  `The user declined: the ${noun} ${show.name(name)} of Library ${libraryId} stays as it was. Do not call again unless the user asks.`;

/** A write of unknown outcome: the read afterwards did not find it done, or failed. */
export function unconfirmedText(
  { action, name, url, status }: { action: string; name: string; url: string; status?: number },
  { noun, tool }: DefinitionKind,
): string {
  const answer = status === undefined ? "sent no answer" : `answered HTTP ${status}`;
  return `The Content Server at ${url} ${answer} to the ${action} of the ${noun} ${quotedName(name)}, and a read afterwards did not find it done. Check it by calling ${tool} with action list before calling again.`;
}
