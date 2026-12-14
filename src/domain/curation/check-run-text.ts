// The text of a check run (ADR-0010): what calibre_check_metadata shows the model, every fact of its
// structuredContent included, since some clients show only the text. Each issue line carries its fix,
// the ready change included, so a text-only client can apply it. Pure.
import { sentExpressionLine } from "../book/sent-expression.js";
import type { MetadataCheckRun } from "./check-run.js";
import { MAX_CHECKED_BOOKS } from "./check-run.js";
import type { MetadataIssue } from "./metadata-check.js";

/**
 * What a run says when the Write gate is off (Q18): calibre_update_book is not listed, so the fixes
 * are applied in Calibre, or after the human turns writes on.
 */
export const WRITES_OFF_NOTE =
  "Writes are off, so calibre_update_book is not listed: apply a fix in Calibre, or ask the user to set CALIBRE_MCP_ENABLE_WRITE=1 and restart this server.";

/** The run as the model reads it: what was checked, the counts, one page of issue lines, and how to go on. */
export function formatCheckRun(run: MetadataCheckRun): string {
  const shown = run.issues.length;
  return [
    `Checked ${run.booksRead} of ${plural(run.matched, "Book")} matched by ${selectionWords(run)} in Library ${run.libraryId}: ${plural(run.total, "issue")}.`,
    ...sentLine(run),
    ...run.hints,
    `Counts: ${run.counts.map(({ check, count }) => `${check} ${count}`).join(", ")}.`,
    ...cappedLine(run),
    ...notFoundLine(run),
    ...(shown === 0 ? [] : [`Showing ${shown} of ${plural(run.total, "issue")} from offset ${run.offset}:`]),
    ...run.issues.map(issueLine),
    ...(run.writesOff ? [WRITES_OFF_NOTE] : []),
    ...(run.nextCursor === null ? [] : [`Next: cursor ${run.nextCursor}`]),
  ].join("\n");
}

/** Names the expression Calibre got, when the query was rewritten for it. */
function sentLine({ query, sentQuery }: MetadataCheckRun): string[] {
  return query === null || sentQuery === null ? [] : [sentExpressionLine(query, sentQuery)];
}

/** One issue, its fix and, when the fix is ready, the call that applies it. */
function issueLine({ bookId, title, check, severity, message, fix }: MetadataIssue): string {
  // only the identifiers change has a tool; the message of the other one already names its value
  const apply =
    fix.tool === null || fix.changes === null || !("identifiers" in fix.changes)
      ? ""
      : ` Apply: ${fix.tool} with book_id ${bookId}, identifiers ${JSON.stringify(fix.changes.identifiers)}.`;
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

/** What the model reads when a call names Books both by query and by book_ids. */
export function describeSelectionBoth(): string {
  return "The call names Books both by query and by book_ids. Name them one way: pass query, or book_ids alone.";
}

const plural = (n: number, noun: string): string => `${n} ${n === 1 ? noun : `${noun}s`}`;
