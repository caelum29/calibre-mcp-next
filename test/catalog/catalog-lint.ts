// Catalog lint (ADR-0008): deterministic checks over the `tools/list` result, run in `pnpm check`.
// Every rule is a small function returning violations that name the tool and the field, so a
// failure says what to fix. The thresholds follow ADR-0008 and ADR-0010.
import type { Client } from "@modelcontextprotocol/client";

export type ListedTool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];

export interface Violation {
  rule: string;
  /** The tool or tools at fault. */
  tools: string[];
  /** The parameter, hint or schema the violation is about, when there is one. */
  field?: string;
  message: string;
}

export const MAX_DESCRIPTION_CHARS = 1000;
export const MAX_FIRST_SENTENCE_CHARS = 200;
export const MAX_OUTPUT_SCHEMA_CHARS = 1500;
/** The whole `tools/list` result, as JSON. About 25 tools at the per-tool budgets above. */
export const MAX_CATALOG_CHARS = 40_000;

const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

/**
 * One concept, one parameter name across the catalog (ADR-0008, *Context Engineering* §4.2.1).
 * Each group lists the spellings that mean the same thing; a catalog may use only one of them.
 */
const CONCEPTS = {
  "Book id": ["id", "bookId", "book_id", "bookid"],
  "Book ids": ["ids", "bookIds", "book_ids", "bookids"],
  Library: ["library", "libraryId", "library_id", "lib"],
  Format: ["format", "fmt", "fileFormat", "file_format"],
  Cursor: ["cursor", "pageToken", "page_token", "next"],
};

const SNAKE_TOKEN = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** Each input parameter with its description, when it has a string one. */
function paramsOf(tool: ListedTool): Map<string, string | undefined> {
  const params = new Map<string, string | undefined>();
  for (const [name, schema] of Object.entries(tool.inputSchema.properties ?? {})) {
    const description =
      typeof schema === "object" && schema !== null && !Array.isArray(schema) ? schema["description"] : undefined;
    params.set(name, typeof description === "string" ? description : undefined);
  }
  return params;
}

/** Up to the first `. ` (or the end): what tool search reads first. */
export function firstSentence(description: string): string {
  const end = description.search(/[.!?](\s|$)/);
  return end === -1 ? description : description.slice(0, end + 1);
}

interface Found {
  rule: string;
  tool: ListedTool;
  message: string;
  field?: string;
}

function violation({ rule, tool, message, field }: Found): Violation {
  const found: Violation = { rule, tools: [tool.name], message: `${tool.name}: ${message}` };
  if (field !== undefined) found.field = field;
  return found;
}

function lintDescription(tool: ListedTool): Violation[] {
  const description = tool.description ?? "";
  if (description.trim() === "") return [violation({ rule: "description", tool, message: "has no description" })];
  const out: Violation[] = [];
  if (description.length > MAX_DESCRIPTION_CHARS) {
    const message = `description is ${description.length} chars, over ${MAX_DESCRIPTION_CHARS}`;
    out.push(violation({ rule: "description-length", tool, message }));
  }
  out.push(...lintFirstSentence(tool, firstSentence(description)), ...lintSections(tool, description));
  return out;
}

/** The first sentence is what a user would type: no tool names, parameter names or code. */
function lintFirstSentence(tool: ListedTool, sentence: string): Violation[] {
  const problems = [
    sentence.length > MAX_FIRST_SENTENCE_CHARS ? `is ${sentence.length} chars, over ${MAX_FIRST_SENTENCE_CHARS}` : "",
    /^(this tool|the tool|tool\b|returns?\b)/i.test(sentence) ? "describes the tool, not the user's request" : "",
    /`|\b[a-z]+_[a-z0-9_]+\b|\b[a-z]+[A-Z]\w*\b/.test(sentence) ? "uses code identifiers instead of user words" : "",
  ];
  return problems.flatMap((p) =>
    p === "" ? [] : [violation({ rule: "first-sentence", tool, message: `the first sentence ${p}: "${sentence}"` })],
  );
}

/** After the first sentence: when to use it, when not and what instead, what a failure looks like. */
const SECTIONS: [string, RegExp, string][] = [
  ["when-to-use", /\buse (it|this)\b|\bwhen\b/i, "does not say when to use it"],
  ["when-not", /\bnot for\b|\bdo not use\b|\bdon't use\b/i, "does not say when not to use it"],
  ["instead", /\buse [a-z][\w.-]* instead\b/i, 'does not name the tool to "use X instead"'],
  ["failure", /\b(error|fails?|failure|cannot)\b/i, "does not say what a failure looks like"],
];

function lintSections(tool: ListedTool, description: string): Violation[] {
  return SECTIONS.flatMap(([rule, re, message]) => (re.test(description) ? [] : [violation({ rule, tool, message })]));
}

const INSTEAD = /\buse `?([\w.-]+)`? instead\b/gi;

/**
 * A word that should name a tool must be one: the X of "use X instead", and any snake_case word
 * with a tool-name prefix that is not a parameter of this tool.
 */
function lintReferences(tool: ListedTool, names: Set<string>, prefixes: Set<string>): Violation[] {
  const own = paramsOf(tool);
  const description = tool.description ?? "";
  const named = [...description.matchAll(INSTEAD)].map((m) => m[1] ?? "");
  const lookalikes = (description.match(SNAKE_TOKEN) ?? []).filter(
    (word) => prefixes.has(word.split("_")[0] ?? "") && !own.has(word),
  );
  return [...new Set([...named, ...lookalikes])].flatMap((word) =>
    names.has(word)
      ? []
      : [
          violation({
            rule: "unknown-tool",
            tool,
            message: `names "${word}", which is not a tool in the catalog`,
            field: word,
          }),
        ],
  );
}

function lintParameters(tool: ListedTool): Violation[] {
  return [...paramsOf(tool)].flatMap(([name, description]) =>
    description === undefined || description.trim() === ""
      ? [violation({ rule: "param-description", tool, message: `parameter "${name}" has no description`, field: name })]
      : [],
  );
}

function lintAnnotations(tool: ListedTool): Violation[] {
  const out: Violation[] = [];
  if (!tool.title) out.push(violation({ rule: "title", tool, message: "has no top-level title" }));
  for (const hint of HINTS) {
    if (typeof tool.annotations?.[hint] !== "boolean") {
      out.push(
        violation({ rule: "annotations", tool, message: `annotation ${hint} is not set explicitly`, field: hint }),
      );
    }
  }
  return out;
}

function lintOutputSchema(tool: ListedTool): Violation[] {
  const size = tool.outputSchema === undefined ? 0 : JSON.stringify(tool.outputSchema).length;
  if (size <= MAX_OUTPUT_SCHEMA_CHARS) return [];
  const message = `outputSchema is ${size} chars, over ${MAX_OUTPUT_SCHEMA_CHARS}`;
  return [violation({ rule: "output-schema-size", tool, message, field: "outputSchema" })];
}

/** One spelling per concept: `id` in one tool and `bookId` in another is a violation naming both. */
function lintVocabulary(tools: ListedTool[]): Violation[] {
  const out: Violation[] = [];
  for (const [concept, spellings] of Object.entries(CONCEPTS)) {
    const users = new Map<string, string[]>();
    for (const tool of tools) {
      for (const name of [...paramsOf(tool).keys()].filter((n) => spellings.includes(n))) {
        users.set(name, [...(users.get(name) ?? []), tool.name]);
      }
    }
    if (users.size < 2) continue;
    const detail = [...users].map(([name, by]) => `"${name}" in ${by.join(", ")}`).join("; ");
    out.push({
      rule: "one-name-per-concept",
      tools: [...new Set([...users.values()].flat())],
      field: concept,
      message: `${concept} is spelled several ways: ${detail}. Use one name everywhere.`,
    });
  }
  return out;
}

/** Characters of the `tools/list` result as JSON: what a host loads when it loads every tool. */
export function catalogSize(tools: ListedTool[]): number {
  return JSON.stringify({ tools }).length;
}

/** Every violation in the catalog, in tool order, then the catalog-wide rules. */
export function lintCatalog(tools: ListedTool[]): Violation[] {
  const names = new Set(tools.map((t) => t.name));
  const prefixes = new Set(tools.map((t) => t.name.split("_")[0] ?? ""));
  const perTool = tools.flatMap((tool) => [
    ...lintDescription(tool),
    ...lintReferences(tool, names, prefixes),
    ...lintParameters(tool),
    ...lintAnnotations(tool),
    ...lintOutputSchema(tool),
  ]);
  const size = catalogSize(tools);
  const total: Violation[] =
    size > MAX_CATALOG_CHARS
      ? [{ rule: "catalog-size", tools: [], message: `tools/list is ${size} chars, over ${MAX_CATALOG_CHARS}` }]
      : [];
  return [...perTool, ...lintVocabulary(tools), ...total];
}
