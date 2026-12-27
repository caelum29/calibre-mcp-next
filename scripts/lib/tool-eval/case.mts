// The case format of the tool-selection eval (#25, ADR-0008 "Checks that replace the cap"): a
// realistic request in Ukrainian, English or Russian with the tool or chain it should lead to, tagged
// so scores split by intent, difficulty, language and source. The case lint keeps the files honest
// against the live tools/list: a renamed tool or parameter cannot silently leave stale cases.
import { createHash } from "node:crypto";
import { readCase, type CaseShape } from "./case-shape.mjs";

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
  /** Read only through a narrowing guard (MCP Apps `ui`, `anthropic/alwaysLoad`). */
  _meta?: object | undefined;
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
 * What one argument must be: a literal (numbers and arrays as the server's input coercion reads them,
 * objects compared whole), any of several literals, a string (or string array) containing one of the
 * substrings, in any case, or left out of the call.
 */
export type ArgumentExpectation = JsonValue | { $one_of: JsonValue[] } | { $contains: string[] } | { $absent: true };

/** The arguments of one expected call that are checked, by name. */
export type ArgumentSet = { [name: string]: ArgumentExpectation };

/** One expected call: the tool, and the arguments checked (others are not). */
export interface ExpectedCall {
  tool: string;
  arguments?: ArgumentSet | undefined;
  /** Argument sets instead of `arguments`: the call must match one of them (#895). */
  anyOfArguments?: ArgumentSet[] | undefined;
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
    /** Substrings, one of which the model's final answer must contain, in any case. */
    answer?: { $contains: string[] } | undefined;
  };
  /** `off`: the model is offered the tools of a server with no write tool (#36). On when unset. */
  writeGate?: "on" | "off" | undefined;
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

/** The holdout lives under a `holdout/` folder; every other case file is dev. */
const splitOf = (path: string): Split => (path.split("/").includes("holdout") ? "holdout" : "dev");

/** Any parsed JSON as a `JsonValue`, checked, so no `any` leaks out of `JSON.parse`. */
export function asJson(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) return value.map(asJson);
  if (typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, asJson(v)]));
  throw new Error(`not JSON: ${typeof value}`);
}

const NOT_A_LIST = "not a JSON list of cases";

/** The cases of one file as read, or why the file itself is unreadable. */
function readFile(file: CaseFile): { cases: CaseShape[] } | { problem: string } {
  let parsed: JsonValue;
  try {
    parsed = asJson(JSON.parse(file.text));
  } catch {
    return { problem: NOT_A_LIST };
  }
  if (!Array.isArray(parsed)) return { problem: NOT_A_LIST };
  const where = { file: file.path, split: splitOf(file.path) };
  return { cases: parsed.map((value) => readCase(value, where)) };
}

/** The cases of every file, each tagged with its file and split; the holdout lives under `holdout/`. */
export function parseCases(files: readonly CaseFile[]): EvalCase[] {
  return files.flatMap((file) => {
    const read = readFile(file);
    if ("problem" in read) throw new Error(`${file.path}: ${read.problem}; run the case lint first`);
    return read.cases.map((shape) => {
      if (!shape.ok) throw new Error(`${file.path}: ${shape.problems.join("; ")}; run the case lint first`);
      return shape.value;
    });
  });
}

/** Names the frozen case set: the first 12 hex digits of a hash over every file, in path order. */
export function datasetVersion(files: readonly CaseFile[]): string {
  const hash = createHash("sha256");
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) hash.update(`${file.path}\n${file.text}\n`);
  return hash.digest("hex").slice(0, 12);
}

/** Every problem in the case files against the tools the server lists; empty when all is well. */
export function lintCases(files: readonly CaseFile[], catalog: readonly CatalogTool[]): LintFinding[] {
  const tools = new Map(catalog.map((tool) => [tool.name, tool]));
  const firstFileOf = new Map<string, string>();
  return files.flatMap((file): LintFinding[] => {
    const read = readFile(file);
    if ("problem" in read) return [{ file: file.path, message: read.problem }];
    return read.cases.flatMap((shape) => {
      const messages = shape.ok ? caseProblems(shape.value, { tools, firstFileOf }) : shape.problems;
      const caseId = shape.ok ? shape.value.id : shape.caseId;
      return messages.map((message) => ({ file: file.path, caseId, message }));
    });
  });
}

/** What the per-case checks look up: the listed tools, and where each id was first seen. */
interface LintContext {
  tools: ReadonlyMap<string, CatalogTool>;
  firstFileOf: Map<string, string>;
}

/** The problems of one well-formed case. */
function caseProblems(evalCase: EvalCase, context: LintContext): string[] {
  return [
    ...duplicateId(evalCase, context.firstFileOf),
    ...evalCase.expect.chain.flatMap((call) => callProblems(call, context.tools)),
    ...gateProblems(evalCase, context.tools),
    ...stringsOf(evalCase)
      .flatMap(pathsIn)
      .map((path) => `path-like string ${path}: anonymize it before commit`),
    ...(evalCase.split === "holdout" ? pastedInto(evalCase.request, context.tools) : []),
  ];
}

function duplicateId(evalCase: EvalCase, firstFileOf: Map<string, string>): string[] {
  const first = firstFileOf.get(evalCase.id);
  if (first !== undefined) return [`id also used in ${first}`];
  firstFileOf.set(evalCase.id, evalCase.file);
  return [];
}

/** Every argument set an expected call may match: one of `anyOfArguments`, else its `arguments`. */
export const argumentSetsOf = (call: ExpectedCall): ArgumentSet[] => call.anyOfArguments ?? [call.arguments ?? {}];

/** An expected call must name a listed tool and only arguments its input schema declares. */
function callProblems(call: ExpectedCall, tools: ReadonlyMap<string, CatalogTool>): string[] {
  const tool = tools.get(call.tool);
  if (tool === undefined) return [`unknown tool ${call.tool}: tools/list has no such tool`];
  const declared = Object.keys(tool.inputSchema.properties ?? {});
  return argumentSetsOf(call)
    .flatMap((set) => Object.keys(set))
    .filter((name) => !declared.includes(name))
    .map((name) => `${call.tool} takes no argument ${name}`);
}

/** A case with the Write gate off cannot expect a write tool: the server it runs on lists none. */
function gateProblems(evalCase: EvalCase, tools: ReadonlyMap<string, CatalogTool>): string[] {
  if (evalCase.writeGate !== "off") return [];
  return evalCase.expect.chain
    .filter((call) => tools.get(call.tool)?.annotations?.readOnlyHint === false)
    .map((call) => `${call.tool} is a write tool: it is not listed with the Write gate off`);
}

/** Every string a case holds: the request and each string in its expected calls. */
function stringsOf(evalCase: EvalCase): string[] {
  const walk = (value: JsonValue): string[] => {
    if (typeof value === "string") return [value];
    if (Array.isArray(value)) return value.flatMap(walk);
    if (typeof value === "object" && value !== null) return Object.values(value).flatMap(walk);
    return [];
  };
  return [evalCase.request, ...evalCase.expect.chain.flatMap((call) => argumentSetsOf(call).flatMap(walk))];
}

/**
 * A path on someone's disk: a home or relative start with segments, two or more segments from the
 * root, a relative path ending in a file name, or a Windows drive path; never inside a word or a URL. A bare file name (`time-machine.epub`) or a
 * Calibre search (`tags:sci-fi`) is not one; sessions name files, and private folders leak names.
 */
const PATH_LIKE = new RegExp(
  [
    // ~/Downloads, ./books/x: one segment is enough after a home or relative start
    /(?<![\w.~/\\:])(?:~|\.{1,2})(?:\/[^\s/"'`]+)+/.source,
    // /Users/reader/Books: two segments or more from the root
    /(?<![\w.~/\\:])(?:\/[^\s/"'`]+){2,}/.source,
    // Books/Fantasy/a.epub: a relative path that ends in a file name
    /(?<![\w./\\:-])[\w-]+(?:\/[\w-]+)*\/[\w-]+\.[A-Za-z0-9]{2,5}\b/.source,
    // C:\Books\x.pdf
    /(?<!\w)[A-Za-z]:\\[^\s"'`]+/.source,
  ].join("|"),
  "g",
);

/** The first path-like part of a string: one finding per string, as a path with a space would match twice. */
const pathsIn = (value: string): string[] => (value.match(PATH_LIKE) ?? []).slice(0, 1);

/** Lower case, single spaces: how a pasted request is compared with a description. */
const normalized = (value: string): string => value.toLowerCase().replaceAll(/\s+/g, " ").trim();

/** A holdout request found in a tool description: it was used to tune it (AI Evals course, lesson 028). */
function pastedInto(request: string, tools: ReadonlyMap<string, CatalogTool>): string[] {
  return [...tools.values()].flatMap((tool) =>
    normalized(tool.description ?? "").includes(normalized(request))
      ? [`the holdout request is in the description of ${tool.name}: holdout cases never tune descriptions`]
      : [],
  );
}
