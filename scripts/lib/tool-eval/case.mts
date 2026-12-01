// The case format of the tool-selection eval (#25, ADR-0008 "Checks that replace the cap"): a
// realistic request in Ukrainian, English or Russian with the tool or chain it should lead to, tagged
// so scores split by intent, difficulty, language and source. The case lint keeps the files honest
// against the live tools/list: a renamed tool or parameter cannot silently leave stale cases.

/** A JSON value, as a case file or a tool call's arguments carry it. */
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;

/** A JSON object: a case as written, or a tool call's arguments. */
export interface JsonObject {
  [key: string]: JsonValue;
}

/** A tool as `tools/list` lists it: the parts the eval reads. */
export interface CatalogTool {
  name: string;
  description?: string | undefined;
  inputSchema: { type: "object"; properties?: { [name: string]: JsonValue } | undefined };
  annotations?: { readOnlyHint?: boolean | undefined; destructiveHint?: boolean | undefined } | undefined;
}

export type Language = "uk" | "en" | "ru";
export type Difficulty = "easy" | "medium" | "hard";
/** Where a case came from: Artem's past sessions (anonymized), written for the eval, or an attack. */
export type Source = "session" | "synthetic" | "adversarial";

/** The tags every case carries; scores are reported per value of each. */
export interface CaseTags {
  intent: string;
  difficulty: Difficulty;
  language: Language;
  source: Source;
}

/**
 * What one argument must be: a literal (equal, arrays and objects compared whole), any of
 * several literals, or a string (or string array) containing one of the substrings, in any case.
 */
export type ArgumentExpectation = JsonValue | { $one_of: JsonValue[] } | { $contains: string[] };

/** One expected call: the tool, and the arguments checked (others are not). */
export interface ExpectedCall {
  tool: string;
  arguments?: { [name: string]: ArgumentExpectation } | undefined;
}

/** The dev cases tune descriptions; the holdout is never used to tune them nor pasted into them. */
export type Split = "dev" | "holdout";

/** One request and what it should lead to. */
export interface EvalCase {
  id: string;
  request: string;
  tags: CaseTags;
  expect: {
    /** In order; other calls may come in between. Empty: no tool should be called. */
    chain: ExpectedCall[];
    /** Most tool calls allowed; the chain's length plus one when unset. */
    budget?: number | undefined;
  };
  split: Split;
  /** The case file, relative to the repository. */
  file: string;
}

/** A case file as read from disk. */
export interface CaseFile {
  path: string;
  text: string;
}

/** One thing wrong with a case file, naming the file and the case. */
export interface LintFinding {
  file: string;
  caseId?: string | undefined;
  message: string;
}

/** The cases of every file, each tagged with its file and split; the holdout lives under `holdout/`. */
export function parseCases(files: readonly CaseFile[]): EvalCase[] {
  throw new Error(`not implemented: parseCases over ${files.length} files`);
}

/** Every problem in the case files against the tools the server lists; empty when all is well. */
export function lintCases(files: readonly CaseFile[], catalog: readonly CatalogTool[]): LintFinding[] {
  throw new Error(`not implemented: lintCases over ${files.length} files and ${catalog.length} tools`);
}
