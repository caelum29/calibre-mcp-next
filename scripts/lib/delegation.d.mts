// Types for delegation.mjs, so the TypeScript tests can import it without allowJs.

/** What `gh` gave of the issues a body closes: those it read, and why it stopped when one could not be read. */
export interface ClosedIssues {
  readonly issues: readonly { readonly number: number; readonly labels: readonly { readonly name: string }[] }[];
  readonly failed?: string | undefined;
}
