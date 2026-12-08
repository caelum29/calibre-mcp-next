// The Search expression the server sends to Calibre for an agent's: its ISBNs in both forms (#237)
// and the parentheses of its regexes escaped again for Calibre's parser (#465, ADR-0042). Pure.

/** The expression to send to Calibre, and whether it differs from the one given. */
export interface SentExpression {
  query: string;
  rewritten: boolean;
}

/** The expression sent for `query`: every rewrite applied, everything else as written. */
export function sentExpression(query: string): SentExpression {
  throw new Error(`not implemented: sentExpression(${query})`);
}
