// What the Metadata check rules share: the shape of a rule over one Book, and the issue it gives. Pure.
import { isLongValue } from "../../book-text/long-value.js";
import type { CheckedBook, IssueSeverity, MetadataCheck, MetadataFix, MetadataIssue } from "../metadata-check.js";

/** A check of one Book: its issue, or undefined when the Book passes. */
export type BookRule = (book: CheckedBook) => MetadataIssue | undefined;

/** What a check says of one Book it fails. */
export interface Finding {
  message: string;
  fix: MetadataFix;
  /** `warn` when left out. */
  severity?: IssueSeverity;
  /** The values from outside the Library that `message` names. */
  names?: string[];
}

/** The Metadata issue of `book` under `check`. */
export const issueOf = (
  book: Pick<CheckedBook, "id" | "title">,
  check: MetadataCheck,
  { message, fix, severity = "warn", names = [] }: Finding,
): MetadataIssue => {
  const outside = names.filter(isLongValue);
  const issue = { bookId: book.id, title: book.title, check, severity, message, fix };
  return outside.length === 0 ? issue : { ...issue, outside };
};

/** A fix that is only words: no tool applies it and no value is known. */
export const adviceOnly = (advice: string): MetadataFix => ({ advice, tool: null, changes: null });
