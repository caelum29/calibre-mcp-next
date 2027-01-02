// A call's values for custom columns of datatype comments (ADR-0049, #517): each written by how Calibre
// interprets its column, and what its write removed and lost. Pure: the columns are the Book's, as read.
import type { CustomField } from "../book/book.js";
import { err, ok, type Result } from "../kernel/result.js";
import type { CommentsColumnReport, CustomValue, FieldDiff, FieldEdits } from "./book-update.js";
import { longTextToWrite, type FieldRefusal } from "./field-edit-rules.js";
import type { FieldChanges, StoredFields } from "./field-values.js";
import { lostMarkup } from "./lost-markup.js";

/** What the sanitiser removed from each comments column a call sets, by column key; empty lists included. */
export type RemovedByColumn = Readonly<Record<string, readonly string[]>>;

/** A call's Field edits with each comments column's value as it will be stored. */
export interface ColumnEditsToWrite<E extends FieldEdits> {
  edits: E;
  removed: RemovedByColumn;
}

/** How Calibre interprets a comments column; one that does not say is HTML, Calibre's default. */
const formOf = (column: CustomField) => column.interpretAs ?? "html";

/** The value to write in one comments column, or why not; null clears it as "" does. */
function columnToWrite(column: CustomField, value: CustomValue) {
  const field = column.key;
  const form = formOf(column);
  // Calibre answers a markdown column with rendered HTML, so no write to it can be verified.
  if (form === "markdown") return err({ code: "invalid_input", reason: "markdown_column", field } as const);
  if (value !== null && typeof value !== "string") {
    return err({ code: "invalid_input", reason: "column_not_text", field, value } as const);
  }
  return longTextToWrite(value ?? "", { field, html: form === "html" });
}

/**
 * `edits` with the value of each comments column among `columns` as it will be stored, and what the
 * sanitiser removed, or the refusal of the first column that cannot be written. A key that names no
 * such column is left as it is.
 */
export function commentsColumnsToWrite<E extends FieldEdits>(
  columns: readonly CustomField[],
  edits: E,
): Result<ColumnEditsToWrite<E>, FieldRefusal> {
  if (edits.customFields === undefined) return ok({ edits, removed: {} });
  const customFields = { ...edits.customFields };
  const removed: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(edits.customFields)) {
    const column = columns.find((field) => field.key === key && field.datatype === "comments");
    if (column === undefined) continue;
    const written = columnToWrite(column, value);
    if (!written.ok) return written;
    customFields[key] = written.value.value;
    removed[key] = written.value.removed;
  }
  return ok({ edits: { ...edits, customFields }, removed });
}

/**
 * The Comments and the html comments columns `changes` sets, as Calibre stores them: trimmed, null when
 * cleared. From 9.22 `set-fields` answers them re-written (`&quot;` as `"`, scripts gone) while it stores
 * what was sent, so this, not its answer, is their value after the write (#1021).
 */
export function htmlAsSent(columns: readonly CustomField[], changes: FieldChanges): StoredFields {
  const html = new Set([
    "comments",
    ...columns.flatMap((field) => (field.datatype === "comments" && formOf(field) === "html" ? [field.key] : [])),
  ]);
  return Object.fromEntries(
    Object.entries(changes).flatMap(([field, value]) =>
      html.has(field) && typeof value === "string" ? [[field, value.trim() || null]] : [],
    ),
  );
}

/** The elements the change of `field` lost, Comments or an html column; none when it did not change. */
export function lostByChange(field: string, changed: readonly FieldDiff[]): string[] {
  const diff = changed.find((entry) => entry.field === field);
  if (typeof diff?.before !== "string") return [];
  return lostMarkup(diff.before, typeof diff.after === "string" ? diff.after : null);
}

/** What the result says of each comments column the call set, in the order the call named them. */
export function commentsColumnReports(
  columns: readonly CustomField[],
  removed: RemovedByColumn,
  changed: readonly FieldDiff[],
): CommentsColumnReport[] {
  return Object.entries(removed).map(([field, names]) => {
    const column = columns.find((c) => c.key === field);
    const lost = column !== undefined && formOf(column) === "html" ? lostByChange(field, changed) : [];
    return {
      field,
      ...(names.length > 0 && { removed: [...names] }),
      ...(lost.length > 0 && { lostMarkup: lost }),
    };
  });
}
