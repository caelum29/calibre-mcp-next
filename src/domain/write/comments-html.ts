// The Comments sanitiser (ADR-0049, #515): HTML a model writes into a Book's Comments, rebuilt from
// the markup scanner's tokens so nothing of the input passes through as it came. Pure.

/** What the sanitiser gives: the HTML to store and what it removed, each named once. */
export interface SanitisedHtml {
  html: string;
  removed: string[];
}

/** `input` as HTML a Book's Comments may hold, with what was removed named. */
export function sanitiseCommentsHtml(input: string): SanitisedHtml {
  throw new Error(`not implemented: sanitiseCommentsHtml(${input.length} chars)`);
}
