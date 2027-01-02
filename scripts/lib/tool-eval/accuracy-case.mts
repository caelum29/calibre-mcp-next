// The case format of the query-accuracy eval (#469): a search task and the Book set that answers it,
// as a Calibre Search expression run live on the Test library (`reference`), fixed Book ids (`books`),
// or the Book ids a full-text search must hit (`passages`), plus a call budget. Its files live apart
// from the tool-selection cases, so they never enter that pass rate or its dataset version. A detail
// case (#660) asks for Field values of several Books and lists the facts (`facts`) the answer must hold;
// it lives in detail.json alone, so the Book-set cases' dataset version does not move with it.
import { asJson, type CaseFile, type CaseTags, type JsonObject, type JsonValue, type LintFinding } from "./case.mjs";
import { isObject, readTags, text } from "./case-shape.mjs";
import type { JourneyCase } from "./journey-case.mjs";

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

/** One Field question over several Books and the facts its answer text must hold (#660). */
export interface DetailCase {
  id: string;
  request: string;
  tags: CaseTags;
  expect: { facts: string[]; budget: number };
  /** The case file, relative to the repository. */
  file: string;
}

/** The one file that holds detail cases, and no other case. */
const DETAIL_FILE = "detail.json";

/** Whether `path` is the file of detail cases. */
export const isDetailFile = (path: string): boolean => path.split("/").at(-1) === DETAIL_FILE;

/** A case read from JSON, or why it cannot be. */
type Shape =
  | { ok: true; value: AccuracyCase | DetailCase }
  | { ok: false; caseId: string | undefined; problems: string[] };

const KINDS = ["reference", "books", "passages"] as const;
const NOT_A_LIST = "not a JSON list of cases";
// the Content Server answers 400 to a template search, whatever the case of the word
const TEMPLATE = /template:/i;

const isBookIds = (value: JsonValue | undefined): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((id) => typeof id === "number" && Number.isInteger(id) && id >= 1);

/** The expected set of `expect`, or its problem. */
function readSet(expect: JsonObject, problems: string[]): ExpectedSet {
  const given = KINDS.filter((kind) => expect[kind] !== undefined);
  const [kind] = given;
  if (kind === undefined || given.length > 1) {
    problems.push(`expect needs ${kind === undefined ? "one" : "only one"} of ${KINDS.join(", ")}`);
    return { kind: "books", books: [] };
  }
  if (kind === "reference") {
    const reference = text(expect, "reference", []);
    const problem =
      reference === ""
        ? "expect.reference is not a non-empty string"
        : TEMPLATE.test(reference) && "expect.reference uses template:, which the Content Server refuses";
    if (problem) problems.push(problem);
    return { kind, reference };
  }
  const books = expect[kind];
  if (isBookIds(books)) return { kind, books };
  problems.push(`expect.${kind} is not a list of Book ids`);
  return { kind, books: [] };
}

/** The most tool calls the case allows: required, at least 1. */
function readBudget(value: JsonValue | undefined, problems: string[]): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1) return value;
  problems.push(value === undefined ? "expect.budget is missing" : "expect.budget is not a whole number above 0");
  return 1;
}

function readExpect(value: JsonValue | undefined, problems: string[]): AccuracyCase["expect"] {
  if (!isObject(value)) {
    problems.push("expect is missing");
    return { kind: "books", books: [], budget: 1 };
  }
  return { ...readSet(value, problems), budget: readBudget(value["budget"], problems) };
}

const isFacts = (value: JsonValue | undefined): value is string[] =>
  Array.isArray(value) && value.length > 0 && value.every((fact) => typeof fact === "string" && fact.trim() !== "");

/** The `expect` of a detail case: its facts and budget, and the problem of a second expected set. */
function readDetailExpect(expect: JsonObject, problems: string[]): DetailCase["expect"] {
  if (KINDS.some((kind) => expect[kind] !== undefined)) {
    problems.push(`expect needs only one of ${KINDS.join(", ")}, facts`);
  }
  const { facts } = expect;
  if (!isFacts(facts)) problems.push("expect.facts is not a non-empty list of strings");
  return { facts: isFacts(facts) ? facts : [], budget: readBudget(expect["budget"], problems) };
}

/** Whether a case's `expect` names facts: it is a detail case, whatever else is wrong with it. */
const hasFacts = (expect: JsonValue | undefined): expect is JsonObject =>
  isObject(expect) && expect["facts"] !== undefined;

/** Detail cases live in detail.json and it holds nothing else, so the Book-set dataset version is theirs alone. */
function placeProblem(detail: boolean, file: string): string | undefined {
  if (detail === isDetailFile(file)) return undefined;
  return detail
    ? `a case with expect.facts lives in ${DETAIL_FILE}`
    : `${DETAIL_FILE} holds cases with expect.facts only`;
}

function readAccuracyCase(value: JsonValue, file: string): Shape {
  if (!isObject(value)) return { ok: false, caseId: undefined, problems: ["a case is not an object"] };
  const problems: string[] = [];
  const id = text(value, "id", problems);
  const base = { id, request: text(value, "request", problems), tags: readTags(value["tags"], problems), file };
  const given = value["expect"];
  const evalCase: AccuracyCase | DetailCase = hasFacts(given)
    ? { ...base, expect: readDetailExpect(given, problems) }
    : { ...base, expect: readExpect(given, problems) };
  const place = placeProblem(hasFacts(given), file);
  if (place !== undefined) problems.push(place);
  return problems.length === 0 ? { ok: true, value: evalCase } : { ok: false, caseId: id || undefined, problems };
}

/** The cases of one file as read, or why the file itself is unreadable. */
function readFile(file: CaseFile): Shape[] | string {
  let parsed: JsonValue;
  try {
    parsed = asJson(JSON.parse(file.text));
  } catch {
    return NOT_A_LIST;
  }
  return Array.isArray(parsed) ? parsed.map((value) => readAccuracyCase(value, file.path)) : NOT_A_LIST;
}

/** Every problem in the query-accuracy case files; empty when all is well. */
export function lintAccuracyCases(files: readonly CaseFile[]): LintFinding[] {
  const firstFileOf = new Map<string, string>();
  return files.flatMap((file): LintFinding[] => {
    const read = readFile(file);
    if (typeof read === "string") return [{ file: file.path, message: read }];
    return read.flatMap((shape) => {
      if (!shape.ok) return shape.problems.map((message) => ({ file: file.path, caseId: shape.caseId, message }));
      const first = firstFileOf.get(shape.value.id);
      if (first === undefined) firstFileOf.set(shape.value.id, file.path);
      return first === undefined
        ? []
        : [{ file: file.path, caseId: shape.value.id, message: `id also used in ${first}` }];
    });
  });
}

/** Every case of every file; throws on a file the lint fails. */
function parseAll(files: readonly CaseFile[]): (AccuracyCase | DetailCase)[] {
  return files.flatMap((file) => {
    const read = readFile(file);
    if (typeof read === "string") throw new Error(`${file.path}: ${read}; run the case lint first`);
    return read.map((shape) => {
      if (!shape.ok) throw new Error(`${file.path}: ${shape.problems.join("; ")}; run the case lint first`);
      return shape.value;
    });
  });
}

const isDetailCase = (evalCase: AccuracyCase | DetailCase): evalCase is DetailCase => "facts" in evalCase.expect;
const isBookSetCase = (evalCase: AccuracyCase | DetailCase): evalCase is AccuracyCase => !isDetailCase(evalCase);

/** The Book-set cases of every file; throws on a file the lint fails. */
export function parseAccuracyCases(files: readonly CaseFile[]): AccuracyCase[] {
  return parseAll(files).filter(isBookSetCase);
}

/** The detail cases of every file; throws on a file the lint fails. */
export function parseDetailCases(files: readonly CaseFile[]): DetailCase[] {
  return parseAll(files).filter(isDetailCase);
}

/** The journey cases of every file; throws on a file the lint fails. */
export function parseJourneyCases(files: readonly CaseFile[]): JourneyCase[] {
  throw new Error(`not implemented: ${files.length}`);
}
