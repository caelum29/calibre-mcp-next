// Types for pr-body-arg.mjs, so the TypeScript tests can import it without allowJs.

/** What the hook can tell about a `gh pr create` or `gh pr edit` body before the command runs. */
export type PrBodyArgument =
  | { readonly file: string }
  | { readonly text: string }
  | { readonly unchecked: string }
  | undefined;

/** Where the command runs: its directory and the environment its unassigned variables expand from. */
export type PrBodyContext = { readonly cwd?: string; readonly env?: Readonly<Record<string, string | undefined>> };

/**
 * The body of the first `gh pr create` or `gh pr edit` in `command`: `{ file }` for a body file it can
 * read before the command runs (its variables expanded), `{ text }` for a literal body
 * or the quoted heredoc the command writes to the body file, `{ unchecked }` with the reason it cannot
 * read the body, and undefined only when the command has no body flag.
 */
export function prBodyArgument(command: string, context?: PrBodyContext): PrBodyArgument;
