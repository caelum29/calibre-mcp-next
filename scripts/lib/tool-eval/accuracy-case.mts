// The case format of the query-accuracy eval (#469): a search task and the Book set that answers it,
// as a Calibre Search expression run live on the Test library (`reference`), fixed Book ids (`books`),
// or the Book ids a full-text search must hit (`passages`), plus a call budget. Its files live apart
// from the tool-selection cases, so they never enter that pass rate or its dataset version.
import type { CaseFile, CaseTags, LintFinding } from "./case.mjs";

/** Where a case's expected Book set comes from. */
export type ExpectedSet =
  | { kind: "reference"; reference: string }
  | { kind: "books"; books: number[] }
  | { kind: "passages"; books: number[] };

/** One search task and what answers it. */
export interface AccuracyCase {
  id: string;
  request: string;
  tags: CaseTags;
  expect: ExpectedSet & { budget: number };
  /** The case file, relative to the repository. */
  file: string;
}

/** Every problem in the query-accuracy case files; empty when all is well. */
export function lintAccuracyCases(files: readonly CaseFile[]): LintFinding[] {
  throw new Error(`not implemented: lintAccuracyCases of ${files.length} files`);
}

/** The cases of every file; throws on a file the lint fails. */
export function parseAccuracyCases(files: readonly CaseFile[]): AccuracyCase[] {
  throw new Error(`not implemented: parseAccuracyCases of ${files.length} files`);
}
