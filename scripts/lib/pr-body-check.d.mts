// Types for pr-body-check.mjs, so the TypeScript tests can import it without allowJs.

/** Passes, or fails with one problem per reference closed against the body's words or Left undone item lacking its issue. */
export type PrBodyCheckResult = { readonly ok: true } | { readonly ok: false; readonly problems: string[] };

/**
 * Checks a PR body for a closing keyword that closes an issue the body says it does not close, and, when
 * the body closes an issue, for a `## Left undone` section whose every bullet names its follow-up issue.
 */
export function checkPrBody(body: string | undefined): PrBodyCheckResult;
