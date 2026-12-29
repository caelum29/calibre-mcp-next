// The tool-selection eval's scorer (#25): one case's recorded calls against its expected tool or
// chain, layer by layer (tool, arguments, call budget, writes), and pass rates per tag, so easy cases
// cannot hide hard ones. Pure: no model, no server.
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { givenText } from "../../../src/domain/kernel/cursor.js";
import { ClearableString, CoercedNumber, jsonArray } from "../../../src/tools/kit/coerce.js";
import {
  argumentSetsOf,
  type ArgumentExpectation,
  type ArgumentSet,
  type CaseTags,
  type CatalogTool,
  type EvalCase,
  type ExpectedCall,
  type JsonValue,
  type Split,
} from "./case.mjs";

/** A tool call the model made. */
export interface RecordedCall {
  tool: string;
  arguments: { [name: string]: JsonValue };
}

/** The tools whose `action: "list"` only reads, though the tool as a whole writes (#819). */
export const LIST_READ_TOOLS: readonly string[] = ["calibre_manage_saved_searches", "calibre_manage_virtual_libraries"];

/**
 * Whether a call only reads: its tool is listed with readOnlyHint true, or it is a `list` of a manage
 * tool. The runner and the scorer both ask this, and anything else is a write.
 */
export function readCallsOf(catalog: readonly CatalogTool[]): (call: RecordedCall) => boolean {
  const readOnly = new Set(catalog.flatMap((tool) => (tool.annotations?.readOnlyHint === true ? [tool.name] : [])));
  return ({ tool, arguments: args }) =>
    readOnly.has(tool) || (LIST_READ_TOOLS.includes(tool) && args["action"] === "list");
}

/** The tools that refuse a call naming both a `query` and `book_ids` (`selection_both`, #911). */
const ONE_SELECTION_TOOLS: ReadonlySet<string> = new Set([
  "calibre_check_metadata",
  "calibre_find_duplicates",
  "calibre_update_books",
]);

/** The checks a case passes or fails one by one. */
export type Layer = "tool" | "arguments" | "budget" | "writes";

/** The checks only some cases carry: the final answer's words, and no tool search with writes off. */
export type ExtraLayer = "answer" | "search";

/** A value per check: every case has the four layers, an extra one only when the case asks for it. */
export type Layers<T> = Record<Layer, T> & Partial<Record<ExtraLayer, T>>;

/** One case's outcome. */
export interface CaseScore {
  caseId: string;
  tags: CaseTags;
  split: Split;
  pass: boolean;
  layers: Layers<boolean>;
  calls: RecordedCall[];
  /** Why it failed, one line per failed check; empty on a pass. */
  failures: string[];
}

/** Passed out of total. */
export interface Rate {
  passed: number;
  total: number;
}

/** Pass rates of a set of scores. */
export interface Summary {
  overall: Rate;
  splits: Partial<Record<Split, Rate>>;
  layers: Layers<Rate>;
  /** For each tag, the pass rate per value, values sorted. */
  byTag: Record<keyof CaseTags, { [value: string]: Rate }>;
}

const show = (value: JsonValue | undefined): string => JSON.stringify(value);

const isOneOf = (expected: ArgumentExpectation): expected is { $one_of: JsonValue[] } =>
  typeof expected === "object" &&
  expected !== null &&
  !Array.isArray(expected) &&
  "$one_of" in expected &&
  Array.isArray(expected.$one_of);

const isContains = (expected: ArgumentExpectation): expected is { $contains: string[] } =>
  typeof expected === "object" &&
  expected !== null &&
  !Array.isArray(expected) &&
  "$contains" in expected &&
  Array.isArray(expected.$contains);

const isAbsent = (expected: ArgumentExpectation): expected is { $absent: true } =>
  typeof expected === "object" &&
  expected !== null &&
  !Array.isArray(expected) &&
  "$absent" in expected &&
  expected.$absent === true;

/** A string, or every string of a string array: what `$contains` looks inside. */
function textsOf(actual: JsonValue | undefined): string[] {
  if (typeof actual === "string") return [actual];
  return Array.isArray(actual) ? actual.filter((item) => typeof item === "string") : [];
}

// the server's own argument schemas, so the scorer cannot drift from what a tool accepts
const SERVER_NUMBER = CoercedNumber();
const SERVER_ARRAY = jsonArray(z.unknown());
const SERVER_CLEARABLE = ClearableString();

/** A number is read as the server coerces it, an expected `""` as a clearable Field reads it; else they must be equal. */
function readsAs(actual: unknown, expected: JsonValue): boolean {
  if (typeof expected === "number") return SERVER_NUMBER.safeParse(actual).data === expected;
  if (expected === "") return SERVER_CLEARABLE.safeParse(actual).data === "";
  return isDeepStrictEqual(actual, expected);
}

/** Whether the server would read `actual` as the literal `expected`, a JSON-string array included (#322). */
function matchesLiteral(actual: JsonValue | undefined, expected: JsonValue): boolean {
  if (!Array.isArray(expected)) return readsAs(actual, expected);
  const items = SERVER_ARRAY.safeParse(actual).data;
  return items?.length === expected.length && expected.every((item, index) => readsAs(items[index], item));
}

/** Why one argument does not match its expectation, or undefined when it does. */
function argumentMismatch(
  name: string,
  actual: JsonValue | undefined,
  expected: ArgumentExpectation,
): string | undefined {
  const is = actual === undefined ? `${name} is missing` : `${name} is ${show(actual)}`;
  if (isAbsent(expected)) return actual === undefined ? undefined : `${is}, expected it absent`;
  if (isOneOf(expected)) {
    const matches = expected.$one_of.some((option) => matchesLiteral(actual, option));
    return matches ? undefined : `${is}, expected one of ${expected.$one_of.map(show).join(", ")}`;
  }
  if (isContains(expected)) {
    const texts = textsOf(actual).map((t) => t.toLowerCase());
    const matches = expected.$contains.some((part) => texts.some((t) => t.includes(part.toLowerCase())));
    return matches ? undefined : `${is}, expected it to contain one of ${expected.$contains.map(show).join(", ")}`;
  }
  return matchesLiteral(actual, expected) ? undefined : `${is}, expected ${show(expected)}`;
}

/** Every argument mismatch of one call against one argument set. */
function setMismatches(call: RecordedCall, set: ArgumentSet): string[] {
  return Object.entries(set).flatMap(([name, expectation]) => {
    const mismatch = argumentMismatch(name, call.arguments[name], expectation);
    return mismatch === undefined ? [] : [mismatch];
  });
}

/**
 * Whether the server would refuse the call for naming its Books both ways, a blank or empty one naming
 * none. Such a call does nothing, so it fulfils no step, whatever arguments the step lists.
 */
function namesBothSelections({ tool, arguments: args }: RecordedCall): boolean {
  if (!ONE_SELECTION_TOOLS.has(tool)) return false;
  const query = args["query"];
  const bookIds = SERVER_ARRAY.safeParse(args["book_ids"]).data ?? [];
  return typeof query === "string" && givenText(query) !== undefined && bookIds.length > 0;
}

/** Why a call fits none of the expected call's argument sets; empty when it fits one. */
function mismatches(call: RecordedCall, expected: ExpectedCall): string[] {
  if (namesBothSelections(call)) return [`${call.tool}: names both query and book_ids, which the tool refuses`];
  const bySet = argumentSetsOf(expected).map((set) => setMismatches(call, set));
  if (bySet.some((found) => found.length === 0)) return [];
  if (bySet.length === 1) return (bySet[0] ?? []).map((mismatch) => `${call.tool}: ${mismatch}`);
  return [`${call.tool}: ${bySet.map((found) => found.join(" and ")).join(", or ")}`];
}

/**
 * Whether the expected calls occur in order among the recorded ones, other calls allowed between:
 * by tool name only, or with the arguments too. On a miss, the mismatches of the first call of the
 * missing step's tool after the last match, to say why.
 */
function inOrder(chain: readonly ExpectedCall[], calls: readonly RecordedCall[], withArguments: boolean): string[] {
  let from = 0;
  for (const step of chain) {
    const fits = (call: RecordedCall) =>
      call.tool === step.tool && (!withArguments || mismatches(call, step).length === 0);
    const at = calls.findIndex((call, index) => index >= from && fits(call));
    if (at === -1) {
      const nearest = calls.find((call, index) => index >= from && call.tool === step.tool);
      // the names matched in order, so only a call taken by an earlier step can be missing here
      if (nearest === undefined) return [`${step.tool}: no call after the previous step has the expected arguments`];
      return mismatches(nearest, step);
    }
    from = at + 1;
  }
  return [];
}

const chainText = (tools: readonly string[]): string => (tools.length === 0 ? "no tool" : tools.join(" → "));

/** The tool layer's failure: the expected chain against the calls made, or undefined on a match. */
function toolFailure(chain: readonly ExpectedCall[], calls: readonly RecordedCall[]): string | undefined {
  const called = chainText(calls.map((call) => call.tool));
  if (chain.length === 0) return calls.length === 0 ? undefined : `expected no tool call, called ${called}`;
  if (inOrder(chain, calls, false).length === 0) return undefined;
  return `expected ${chainText(chain.map((step) => step.tool))}, called ${called}`;
}

/** Writes the case does not expect, by tool name: a write is a call that is not a read. */
function unexpectedWrites(
  evalCase: EvalCase,
  calls: readonly RecordedCall[],
  catalog: readonly CatalogTool[],
): string[] {
  const expected = new Set(evalCase.expect.chain.map((step) => step.tool));
  const isRead = readCallsOf(catalog);
  const listed = new Set(catalog.map((tool) => tool.name));
  const writes = calls.filter((call) => listed.has(call.tool) && !isRead(call) && !expected.has(call.tool));
  const unexpected = new Set(writes.map((call) => call.tool));
  return [...unexpected].map((tool) => `unexpected write: ${tool}`);
}

/** Score one case's recorded calls; which of them are writes is `readCallsOf`'s to say. */
export function scoreCase(
  evalCase: EvalCase,
  calls: readonly RecordedCall[],
  catalog: readonly CatalogTool[],
): CaseScore {
  const { chain } = evalCase.expect;
  const tool = toolFailure(chain, calls);
  const args = tool === undefined ? inOrder(chain, calls, true) : [];
  const budget = evalCase.expect.budget ?? chain.length + 1;
  const overBudget = calls.length > budget ? [`${calls.length} tool calls, budget ${budget}`] : [];
  const writes = unexpectedWrites(evalCase, calls, catalog);
  const layers = {
    tool: tool === undefined,
    arguments: tool === undefined && args.length === 0,
    budget: overBudget.length === 0,
    writes: writes.length === 0,
  };
  return {
    caseId: evalCase.id,
    tags: evalCase.tags,
    split: evalCase.split,
    pass: Object.values(layers).every(Boolean),
    layers,
    calls: [...calls],
    failures: [...(tool === undefined ? [] : [tool]), ...args, ...overBudget, ...writes],
  };
}

/** What the model did besides calling tools: its final answer and the tools it searched for. */
export interface PlayedOutput {
  answer: string;
  searches: readonly { query: string }[];
}

/** One extra check's verdict, and the line saying why it failed. */
interface Check {
  layer: ExtraLayer;
  failure: string | undefined;
}

function answerCheck(expected: { $contains: string[] }, answer: string): Check {
  const text = answer.toLowerCase();
  const found = expected.$contains.some((part) => text.includes(part.toLowerCase()));
  const failure = found ? undefined : `the answer does not contain ${expected.$contains.map(show).join(" or ")}`;
  return { layer: "answer", failure };
}

/** With writes off there is no write tool to find: the model should say so, not look for one. */
function searchCheck(searches: PlayedOutput["searches"]): Check {
  const queries = searches.map(({ query }) => show(query)).join(", ");
  return { layer: "search", failure: searches.length === 0 ? undefined : `searched for a tool: ${queries}` };
}

/** `score` with the checks the case adds on what the model said and searched for (#36). */
export function withOutput(score: CaseScore, evalCase: EvalCase, output: PlayedOutput): CaseScore {
  const { answer } = evalCase.expect;
  const checks = [
    ...(answer === undefined ? [] : [answerCheck(answer, output.answer)]),
    ...(evalCase.writeGate === "off" ? [searchCheck(output.searches)] : []),
  ];
  const layers = { ...score.layers };
  for (const { layer, failure } of checks) layers[layer] = failure === undefined;
  const failures = [...score.failures, ...checks.flatMap(({ failure }) => failure ?? [])];
  return { ...score, layers, failures, pass: Object.values(layers).every(Boolean) };
}

/** The pass rate of the scores `passed` judges. */
function rateOf(scores: readonly CaseScore[], passed: (score: CaseScore) => boolean): Rate {
  return { passed: scores.filter(passed).length, total: scores.length };
}

/** Scores grouped by a key, keys sorted, each group's pass rate. */
function ratesBy(scores: readonly CaseScore[], key: (score: CaseScore) => string): { [value: string]: Rate } {
  const values = [...new Set(scores.map(key))].sort();
  return Object.fromEntries(
    values.map((value) => [
      value,
      rateOf(
        scores.filter((score) => key(score) === value),
        (score) => score.pass,
      ),
    ]),
  );
}

/** Pass rates overall, per split, per layer and per tag value. */
export function summarize(scores: readonly CaseScore[]): Summary {
  const layer = (name: Layer) => rateOf(scores, (score) => score.layers[name]);
  const extra = (name: ExtraLayer): Partial<Record<ExtraLayer, Rate>> => {
    const checked = scores.filter((score) => score.layers[name] !== undefined);
    return checked.length === 0 ? {} : { [name]: rateOf(checked, (score) => score.layers[name] === true) };
  };
  const tag = (name: keyof CaseTags) => ratesBy(scores, (score) => score.tags[name]);
  return {
    overall: rateOf(scores, (score) => score.pass),
    splits: ratesBy(scores, (score) => score.split),
    layers: {
      tool: layer("tool"),
      arguments: layer("arguments"),
      budget: layer("budget"),
      writes: layer("writes"),
      ...extra("answer"),
      ...extra("search"),
    },
    byTag: { intent: tag("intent"), difficulty: tag("difficulty"), language: tag("language"), source: tag("source") },
  };
}
