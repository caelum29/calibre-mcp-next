// The text of a check run (ADR-0010): what calibre_check_metadata shows the model, every fact of its
// structuredContent included, since some clients show only the text. Each issue line carries its fix,
// the ready change included, so a text-only client can apply it. Pure.
import type { SelectionBoth, SelectionEmpty } from "../book/named-selection.js";
import { fenceLongWithLegend, type FenceLongValue } from "../book-text/long-value.js";
import type { UntrustedFence } from "../book-text/untrusted-fence.js";
import { sentExpressionLine } from "../book/sent-expression.js";
import type { MetadataCheckRun } from "./check-run.js";
import { MAX_CHECKED_BOOKS } from "./check-run.js";
import type { MetadataFix, MetadataIssue } from "./metadata-check.js";

/**
 * What a run says when the Write gate is off (Q18): calibre_update_book is not listed, so the fixes
 * are applied in Calibre, or after the human turns writes on.
 */
export const WRITES_OFF_NOTE =
  "Writes are off, so calibre_update_book is not listed: apply a fix in Calibre, or ask the user to set CALIBRE_MCP_ENABLE_WRITE=1 and restart this server.";

/** `message` with each long value it names fenced, longest first, so a value inside another is not fenced twice. */
function fencedMessage(message: string, values: readonly string[], fenceLong: FenceLongValue): string {
  const longestFirst = values.toSorted((a, b) => b.length - a.length);
  const pattern = longestFirst.map((value) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join("|");
  return message.replaceAll(new RegExp(pattern, "g"), (value) => fenceLong(value));
}

/** One issue with its long title, the long values of its message and a long author sort fenced (#631). */
function fenceIssue(issue: MetadataIssue, fenceLong: FenceLongValue): MetadataIssue {
  const { title, message, fix, outside } = issue;
  const { changes } = fix;
  return {
    ...issue,
    title: fenceLong(title),
    message: outside === undefined ? message : fencedMessage(message, outside, fenceLong),
    fix:
      changes === null || !("authorSort" in changes)
        ? fix
        : { ...fix, changes: { authorSort: fenceLong(changes.authorSort) } },
  };
}

/** `run` with each long value of its issues fenced (#631). */
export function fenceCheckRun(run: MetadataCheckRun, fenceLong: FenceLongValue): MetadataCheckRun {
  return { ...run, issues: run.issues.map((issue) => fenceIssue(issue, fenceLong)) };
}

/** The run as the model reads it: what was checked, the counts, one page of issue lines, and how to go on; long values inside `fence`. */
export function formatCheckRun(run: MetadataCheckRun, fence?: UntrustedFence): string {
  const long = fence && fenceLongWithLegend((text) => fence.wrap(text));
  const fenceLong: FenceLongValue = long ? long.fenceLong : (value, shown = value) => shown;
  // the issue lines first: the legend is said only when one of them fenced a value
  const issueLines = run.issues.map((issue) => issueLine(issue, fenceLong));
  const shown = run.issues.length;
  return [
    headline(run),
    ...(long?.legend() ?? []),
    ...sentLine(run),
    ...run.hints,
    `Counts: ${run.counts.map(({ check, count }) => `${check} ${count}`).join(", ")}.`,
    ...textLine(run),
    ...cappedLine(run),
    ...notFoundLine(run),
    ...(shown === 0 ? [] : [`Showing ${shown} of ${plural(run.total, "issue")} from offset ${run.offset}:`]),
    ...issueLines,
    ...(run.writesOff ? [WRITES_OFF_NOTE] : []),
    ...(run.nextCursor === null ? [] : [`Next: cursor ${run.nextCursor}`]),
  ].join("\n");
}

/** What was checked and how many issues it has; a run with no_text has read the Books' Fields, not yet every text. */
function headline(run: MetadataCheckRun): string {
  const [verb, soFar] = run.textProgress ? ["Read the metadata of", " so far"] : ["Checked", ""];
  return `${verb} ${run.booksRead} of ${plural(run.matched, "Book")} matched by ${selectionWords(run)} in Library ${run.libraryId}: ${plural(run.total, "issue")}${soFar}.`;
}

/** How far the no_text check has come (#459), so a page of it is never mistaken for the whole Library. */
function textLine({ textProgress, nextCursor }: MetadataCheckRun): string[] {
  if (!textProgress) return [];
  const { checked, total, unknown } = textProgress;
  const more = nextCursor === null ? "" : " Pass the cursor to go on.";
  return [
    `no_text: the text of ${checked} of ${plural(total, "Book")} checked so far; could not tell for ${unknown}.${more}`,
  ];
}

/** Names the expression Calibre got, when the query was rewritten for it. */
function sentLine({ query, sentQuery }: MetadataCheckRun): string[] {
  return query === null || sentQuery === null ? [] : [sentExpressionLine(query, sentQuery)];
}

/** The call that applies a ready fix; `changes` as the run holds them, a long author sort not yet fenced. */
function applyWords(bookId: number, { tool, changes }: MetadataFix, fenceLong: FenceLongValue): string {
  if (tool === null || changes === null) return "";
  const value =
    "identifiers" in changes
      ? `identifiers ${JSON.stringify(changes.identifiers)}`
      : // the fence goes around the quoted value, so the fence's line breaks are not escaped
        `author_sort ${fenceLong(changes.authorSort, JSON.stringify(changes.authorSort))}`;
  return ` Apply: ${tool} with book_id ${bookId}, ${value}.`;
}

/** One issue, its fix and, when the fix is ready, the call that applies it. */
function issueLine(issue: MetadataIssue, fenceLong: FenceLongValue): string {
  const { title, message } = fenceIssue(issue, fenceLong);
  const { bookId, check, severity, fix } = issue;
  const apply = applyWords(bookId, fix, fenceLong);
  return `- Book ${bookId}: ${title} — ${check} (${severity}): ${message} Fix: ${fix.advice}${apply}`;
}

function selectionWords({ query, bookIds }: MetadataCheckRun): string {
  if (bookIds !== null) return `book_ids ${bookIds.join(", ")}`;
  return query === null ? "the whole Library" : `query ${query}`;
}

/** A capped run is a partial report: it says so, so it is never mistaken for a full one (Q5). */
function cappedLine({ capped, matched }: MetadataCheckRun): string[] {
  return capped
    ? [
        `Capped: only the first ${MAX_CHECKED_BOOKS} of the ${matched} Books were read and checked. Narrow the run with query or book_ids to check the rest.`,
      ]
    : [];
}

function notFoundLine({ notFound }: MetadataCheckRun): string[] {
  return notFound.length === 0 ? [] : [`No Book has book_ids ${notFound.join(", ")}.`];
}

/** What the model reads when a run's way of naming Books is refused. */
export function describeSelectionRefusal(reason: (SelectionBoth | SelectionEmpty)["reason"]): string {
  switch (reason) {
    case "selection_both":
      return "The call names Books both by query and by book_ids. Name them one way: pass query, or book_ids alone.";
    case "selection_empty":
      return "The book_ids list names no Book. To run over the whole Library, leave out both book_ids and query.";
  }
}

const plural = (n: number, noun: string): string => `${n} ${n === 1 ? noun : `${noun}s`}`;
