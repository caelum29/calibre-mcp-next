// The Search expression the server sends to Calibre for an agent's: its ISBNs in both forms (#237)
// and the parentheses of its regexes escaped again for Calibre's parser (#465, ADR-0042), and the
// line a result names it with. Pure.
import { oneLine } from "../kernel/one-line.js";
import { expandIsbns, sendsBothForms } from "./isbn-search.js";
import { escapeRegexParens } from "./search-expression.js";

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface SentExpression {
  query: string;
  rewritten: boolean;
}

/** The expression sent for `query`: every rewrite applied, everything else as written. */
export function sentExpression(query: string): SentExpression {
  const sent = escapeRegexParens(expandIsbns(query).query);
  return { query: sent, rewritten: sent !== query };
}

const BOTH_FORMS = "an ISBN matches in both forms (ISBN-10 and ISBN-13)";
const REGEX_ESCAPED = String.raw`a regex keeps the backslash Calibre's parser takes from \( and \)`;

/**
 * The line naming `sent`, the expression sent for `query`, and why it differs. It says "both forms"
 * only when an ISBN was expanded and one was sent in both: a `979` ISBN-13 has no ISBN-10.
 * `subject` names the argument when the result has more than one expression (`within`, #468).
 */
export function sentExpressionLine(query: string, sent: string, subject?: string): string {
  const escaped = escapeRegexParens(query);
  // Only the ISBN expansion makes the sent expression differ from the query with its regexes escaped.
  const isbns = sent !== escaped && sendsBothForms(query);
  const reasons = [...(isbns ? [BOTH_FORMS] : []), ...(escaped === query ? [] : [REGEX_ESCAPED])];
  const line = `${subject === undefined ? "Sent" : `${subject} sent`} to Calibre as ${oneLine(sent)}`;
  return reasons.length === 0 ? `${line}.` : `${line}, so ${reasons.join(" and ")}.`;
}
