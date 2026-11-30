// Types for pr-body-check.mjs, so the TypeScript tests can import it without allowJs.

/** Passes, or fails with one problem per issue reference GitHub would close against what the body says. */
export type PrBodyCheckResult = { readonly ok: true } | { readonly ok: false; readonly problems: string[] };

/** Checks a PR body for a closing keyword that closes an issue the body says it does not close. */
export function checkPrBody(body: string | undefined): PrBodyCheckResult;
