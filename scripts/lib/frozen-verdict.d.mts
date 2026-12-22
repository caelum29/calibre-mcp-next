// Types for frozen-verdict.mjs, so the TypeScript tests can import it without allowJs.

/** 0: the change may wait for Artem until merge; 1: stop and ask before the commit; 2: git failed. */
export interface FrozenVerdictResult {
  code: 0 | 1 | 2;
  report: string;
}

/** Judges what the staged files take from the branch's RED test lines since `base`. */
export function frozenVerdict(input: { cwd: string; base: string }): FrozenVerdictResult;
