// Types for pr-body-check.mjs, so the TypeScript tests can import it without allowJs.

/**
 * Passes, or fails with one problem per reference closed against the body's words, Left undone item or
 * "deferred" list item lacking its issue, missing Left undone or Deviations section, such a section
 * that says `none` and then more text, and a Frozen-test exception section that names no test file or
 * lacks both Artem's approval with a `kind <N>` and a `Pending Artem: <why>` line in the list item
 * that names one.
 */
export type PrBodyCheckResult = { readonly ok: true } | { readonly ok: false; readonly problems: string[] };

/**
 * Checks a PR body for a closing keyword that closes an issue the body says it does not close, and, when
 * the body closes an issue, for a `## Left undone` section whose every bullet names its follow-up issue,
 * a `## Deviations` section, and an issue on every list item that says "deferred"; and, in any body, for
 * a `## Frozen-test exception` section that names its test files with Artem's approval and `kind <N>`,
 * or a `Pending Artem: <why>` line, in each.
 */
export function checkPrBody(body: string | undefined): PrBodyCheckResult;
