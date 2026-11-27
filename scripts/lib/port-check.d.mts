// Types for port-check.mjs, so the TypeScript tests can import it without allowJs.

/** A test file's path (as the report prints it) and its source text. */
export interface TestFile {
  readonly path: string;
  readonly text: string;
}

/** An old assertion with no equal assertion in the ported tests: where it was and its collapsed text. */
export interface MissingAssertion {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

/** Old assertions with no equal assertion in the ported tests, in old file and line order. */
export function missingAssertions(oldFiles: readonly TestFile[], newFiles: readonly TestFile[]): MissingAssertion[];

/** How many assertion statements the files hold, counted as missingAssertions counts them. */
export function countAssertions(files: readonly TestFile[]): number;
