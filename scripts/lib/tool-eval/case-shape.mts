// Reads one case of the tool-selection eval (#25) from parsed JSON: either the typed case, or the
// problems that stop it, each a sentence naming the field. Kept apart from the lint, which adds the
// checks against tools/list.
import type {
  CaseTags,
  Difficulty,
  EvalCase,
  ExpectedCall,
  JsonObject,
  JsonValue,
  Language,
  Source,
  Split,
} from "./case.mjs";

const LANGUAGES: readonly [Language, ...Language[]] = ["uk", "en", "ru"];
const DIFFICULTIES: readonly [Difficulty, ...Difficulty[]] = ["easy", "medium", "hard"];
const SOURCES: readonly [Source, ...Source[]] = ["session", "synthetic", "adversarial"];

/** A case read from JSON, or why it cannot be. */
export type CaseShape = { ok: true; value: EvalCase } | { ok: false; caseId: string | undefined; problems: string[] };

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A non-empty string field, or the problem with it. */
function text(object: JsonObject, key: string, problems: string[]): string {
  const value = object[key];
  if (typeof value === "string" && value.trim() !== "") return value;
  problems.push(value === undefined ? `${key} is missing` : `${key} is not a non-empty string`);
  return "";
}

/** A field that must be one of a closed set: its value (the first allowed when wrong) and the problem, if any. */
function oneOf<T extends string>(object: JsonObject, key: string, allowed: readonly [T, ...T[]]): [T, string?] {
  const value = object[key];
  const found = allowed.find((option) => option === value);
  if (found !== undefined) return [found];
  if (value === undefined) return [allowed[0], `${key} is missing`];
  return [allowed[0], `${key} ${JSON.stringify(value).replaceAll('"', "")} is not one of ${allowed.join(", ")}`];
}

/** `oneOf`, its problem added to `problems`. */
function pick<T extends string>(found: [T, string?], problems: string[]): T {
  if (found[1] !== undefined) problems.push(found[1]);
  return found[0];
}

function readTags(value: JsonValue | undefined, problems: string[]): CaseTags {
  if (!isObject(value)) {
    problems.push("tags is missing");
    return { intent: "", difficulty: "easy", language: "uk", source: "synthetic" };
  }
  return {
    intent: text(value, "intent", problems),
    difficulty: pick(oneOf(value, "difficulty", DIFFICULTIES), problems),
    language: pick(oneOf(value, "language", LANGUAGES), problems),
    source: pick(oneOf(value, "source", SOURCES), problems),
  };
}

/**
 * A `$one_of` must hold a list, a `$contains` a list of strings, a `$absent` true; anything else would
 * match nothing.
 */
function matcherProblems(args: JsonObject, where: string): string[] {
  return Object.entries(args).flatMap(([name, expected]) => {
    if (!isObject(expected)) return [];
    const options = expected["$one_of"];
    const contains = expected["$contains"];
    const problems: string[] = [];
    if (options !== undefined && !Array.isArray(options)) problems.push(`${where}.${name}: $one_of is not a list`);
    const strings =
      Array.isArray(contains) && contains.length > 0 && contains.every((part) => typeof part === "string");
    if (contains !== undefined && !strings) problems.push(`${where}.${name}: $contains is not a list of strings`);
    const absent = expected["$absent"];
    if (absent !== undefined && absent !== true) problems.push(`${where}.${name}: $absent is not true`);
    return problems;
  });
}

function readCall(value: JsonValue, index: number, problems: string[]): ExpectedCall {
  if (!isObject(value) || typeof value["tool"] !== "string") {
    problems.push(`expect.chain[${index}] names no tool`);
    return { tool: "" };
  }
  const args = value["arguments"];
  if (args === undefined) return { tool: value["tool"] };
  if (isObject(args)) {
    problems.push(...matcherProblems(args, `expect.chain[${index}].arguments`));
    return { tool: value["tool"], arguments: args };
  }
  problems.push(`expect.chain[${index}].arguments is not an object`);
  return { tool: value["tool"] };
}

function readExpect(value: JsonValue | undefined, problems: string[]): EvalCase["expect"] {
  if (!isObject(value) || !Array.isArray(value["chain"])) {
    problems.push("expect.chain is missing");
    return { chain: [] };
  }
  const chain = value["chain"].map((call, index) => readCall(call, index, problems));
  const budget = value["budget"];
  if (budget === undefined) return { chain };
  if (typeof budget === "number" && Number.isInteger(budget) && budget >= 0) return { chain, budget };
  problems.push("expect.budget is not a whole number");
  return { chain };
}

/** One case from its JSON, tagged with its file and split. */
export function readCase(value: JsonValue, where: { file: string; split: Split }): CaseShape {
  if (!isObject(value)) return { ok: false, caseId: undefined, problems: ["a case is not an object"] };
  const problems: string[] = [];
  const id = text(value, "id", problems);
  const evalCase: EvalCase = {
    id,
    request: text(value, "request", problems),
    tags: readTags(value["tags"], problems),
    expect: readExpect(value["expect"], problems),
    ...where,
  };
  return problems.length === 0 ? { ok: true, value: evalCase } : { ok: false, caseId: id || undefined, problems };
}
