// Types for merge-policy.mjs, so the TypeScript tests can import it without allowJs.

/** How many undecided Deviations the policy decides ("as built") itself; Artem decides more than that. */
export const MAX_AUTO_DECIDED: number;

/** Whether Artem signed the Deviation: `Decided by Artem <YYYY-MM-DD>: …` inside its bullet. */
export const DECIDED: RegExp;

/** The Deviations the body lists; a `none` bullet is none. */
export function deviationsOf(body: string): { bullet: string; text: string }[];

export interface MergePolicyVerdict {
  allowed: boolean;
  reasons: string[];
  autoDecided: string[];
}

/**
 * Whether a PR that changes `files` (every path, with the old name of a rename) and has `body` may merge
 * without Artem's word on its Deviations: `reasons` say why not; `autoDecided` are the bullets the policy decides.
 */
export function mergePolicy(input: { files: readonly string[]; body: string }): MergePolicyVerdict;
