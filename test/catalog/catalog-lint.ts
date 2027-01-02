// Catalog lint (ADR-0008): deterministic checks over the `tools/list` result, run in `pnpm check`.
// Every rule is a small function returning violations that name the tool and the field, so a
// failure says what to fix. The thresholds follow ADR-0008 and ADR-0010.
import type { Client } from "@modelcontextprotocol/client";
import { z } from "zod";
import { modelVisible } from "../../scripts/lib/tool-eval/server-tools.mjs";

export type ListedTool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];

export interface Violation {
  rule: string;
  /** The tool or tools at fault. */
  tools: string[];
  /** The parameter, hint or schema the violation is about, when there is one: a schema property by its JSON path. */
  field?: string;
  message: string;
}

export const MAX_DESCRIPTION_CHARS = 1000;
export const MAX_FIRST_SENTENCE_CHARS = 200;
export const MAX_OUTPUT_SCHEMA_CHARS = 1500;

/**
 * The only tools allowed past MAX_DESCRIPTION_CHARS, each with its own limit and why (ADR-0008,
 * decided with Artem on 2026-12-04 in #350). A tool not named here stays within the limit.
 */
export const DESCRIPTION_EXCEPTIONS = {
  calibre_check_metadata: {
    max: 1100,
    reason:
      "the sentence on long values coming fenced (#631) does not fit within 1,000 (1076); Artem chose the raise over trimming the description on 2026-12-27",
  },
  calibre_find_books: {
    max: 1200,
    reason:
      "999 chars before #677 added one sentence naming include (1058; the raise was asked for by Artem on 2026-12-16); #498 adds the sentence on Saved searches and Virtual libraries (1131; Artem set the limit to 1150 on 2026-12-23); #496 adds the pointer to calibre_find_duplicates, which the duplicate-copy eval cases needed (1193; Artem set the limit to 1200 on 2026-12-26)",
  },
  calibre_find_duplicates: {
    max: 1100,
    reason:
      "the sentence on long values coming fenced (#631) does not fit within 1,000 (1025); Artem chose the raise over trimming the description on 2026-12-27",
  },
  calibre_get_book: {
    max: 1100,
    reason:
      "994 chars before #461 added the pointer to calibre_lookup_metadata: without it the lookup's eval cases stop at this tool (1074)",
  },
  calibre_update_books: {
    max: 1150,
    reason:
      '992 chars before #350 added a "Not for" line that sends a rename or removal on every Book that has it to the Category item tools, which the eval\'s publisher cases needed (1148)',
  },
} satisfies Record<string, { max: number; reason: string }>;

/**
 * The only tools allowed past MAX_OUTPUT_SCHEMA_CHARS, each with its own limit and why (ADR-0010,
 * decided with Artem on 2026-11-30). A tool not named here stays within the budget.
 */
export const OUTPUT_SCHEMA_EXCEPTIONS = {
  calibre_read_book: {
    max: 1850,
    reason:
      "#969 declares the Figures of a window with their Handles and Captions, how many more, and that none were read",
  },
  calibre_get_book: {
    max: 2100,
    reason:
      "1495 chars before #24 added widget_handle, the Book card's Widget handle the ticket puts in structuredContent, null when the Signer cannot sign (1550); #398 declared a series-like custom column's index beside its value, as the Book's series has one (1576); #183 asks for download_links, cover_link and data_files in structuredContent too (2047); #472 adds book.comments, the Book's description, decided with Artem in #443 row 10 (2096)",
  },
  calibre_status: {
    max: 1910,
    reason:
      "1476 chars before #223 declared write_access ({access, reason}) in full, so a client that reads only the schema sees Write access's shape (1683; decided with Artem on 2026-12-01); #111 asks for converters in the schema too (1901)",
  },
  calibre_check_metadata: {
    max: 1610,
    reason:
      "1492 chars before #459 put how far a no_text run has come in structuredContent, no_text_progress (1604; asked of Artem in #459)",
  },
  calibre_rename_category_item: {
    max: 1780,
    reason:
      "1106 chars before #276 declared author_rename, what an author rename does beyond a tag rename (moved Books, own sort, reordered Books with their count), null for any other Field (1711; asked of Artem in #276); #639 puts its query's Search hints in structuredContent too (1762; asked of Artem in #639)",
  },
  calibre_update_books: {
    max: 1600,
    reason:
      "every per-Book result field stays required; the schema is 1635 chars with the search fields of #244, and 1543 once #246 put each Book's changed Fields in place of tags_before and tags_after and #240 took out the case_renames of #245; #464 put a search Preview's Search hints in structuredContent too (1594; decided with Artem on 2026-12-08)",
  },
  calibre_find_duplicates: {
    max: 2200,
    reason:
      "each group's Books with their Formats, ISBN, date and languages, and two fact lists, so a client that reads only structuredContent needs no calibre_get_book per Book; absent values are left out rather than null to save 150 chars (1944; decided with Artem on 2026-12-09, #490); #635 put its query's Search hints in structuredContent too (1995; decided with Artem on 2026-12-14); #491 added each Book's Annotation count, the sizes of a shared Format and why counts are missing (2171; decided with Artem on 2026-12-23)",
  },
  calibre_add_books: {
    max: 2230,
    reason:
      "1490 chars before #574 declared a large folder's Preview (bytes, formats, sub_folders, first_paths) with its confirmation, expires_at and declined, as the other Write tools give their Previews in structuredContent (2192; decided with Artem on 2026-12-13, #633); #575 asks for the closing line's query in structuredContent too, check_query (2224; decided with Artem on 2026-12-14)",
  },
  calibre_search_full_text: {
    max: 1625,
    reason: "#976 declares each Book's publication year, published (1625; accepted by Artem on 2026-12-27 in #851)",
  },
  calibre_search_in_book: {
    max: 1870,
    reason:
      "#973 declares each Passage's PDF page and its section's start and end (1866; accepted by Artem on 2026-12-27 in #851)",
  },
} satisfies Record<string, { max: number; reason: string }>;
/**
 * The model-facing `tools/list` result, as JSON. About 25 tools at the ~2,500 characters per tool
 * measured on 2026-12-02 (15 tools, 37,687 characters). The rule for the cap and its raises is in
 * ADR-0008. Raised:
 * 65,000 to 70,000 on 2026-12-09, when calibre_find_duplicates (#490) brought it to 68,840;
 * 70,000 to 75,000 on 2026-12-10, when #582 (name_filter) and #584 (folder import) brought it to 70,223;
 * 75,000 to 80,000 on 2026-12-17, when #681 (comments_chars) crossed it from 74,999;
 * 80,000 to 85,000 on 2026-12-23, when #499 (calibre_manage_saved_searches) brought it to 83,184;
 * 85,000 to 90,000 on 2026-12-23, when #500 (calibre_manage_virtual_libraries) brought it to 86,446;
 * 90,000 to 95,000 on 2026-12-26, when #493 (calibre_merge_books) brought it to 90,302;
 * 95,000 to 100,000 on 2026-12-27, when #476 (uuids in every book_id and book_ids) brought it to 95,066;
 * 100,000 to 115,000 on 2027-01-02, when #966 (calibre_list_figures) brought it to 100,216: #851 measured
 * 114,774 with the other tools of Figures and Semantic search, and accepted the raise for all of them.
 */
export const MAX_CATALOG_CHARS = 115_000;

const HINTS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

/**
 * One concept, one wire name (ADR-0008, *Wire names*; *Context Engineering* §4.2.1). Each group
 * lists the spellings that mean the same thing; any but the canonical one fails, in inputs and
 * outputs at any depth, even when it is the only spelling in the catalog.
 */
const CONCEPTS: { concept: string; canonical: string; spellings: string[] }[] = [
  { concept: "Book id", canonical: "book_id", spellings: ["id", "bookId", "bookid"] },
  { concept: "Book ids", canonical: "book_ids", spellings: ["ids", "bookIds", "bookids"] },
  { concept: "Library", canonical: "library_id", spellings: ["library", "libraryId", "lib"] },
  { concept: "Format", canonical: "format", spellings: ["fmt", "fileFormat", "file_format"] },
  { concept: "Cursor", canonical: "cursor", spellings: ["pageToken", "page_token", "next"] },
];

/**
 * Wire names no tool may use, matched exactly (`has_more` is fine), each with why. Unlike a concept
 * they have no one canonical spelling: the right name says what the field counts.
 */
const BANNED_WIRE_NAMES = new Map([
  // a model reads `more` as "there is a next page": #148 renamed it total_capped, #253 after #250 brought it back
  ["more", "name what it counts (#148), e.g. unlisted_count, total_capped"],
]);

/** A wire name: lower snake_case (ADR-0008, *Wire names*). */
const SNAKE_CASE_NAME = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
/** A camelCase identifier inside prose: a lowercase word with an uppercase letter after its start. */
const CAMEL_CASE_WORD = /\b[a-z]+[A-Z]\w*\b/;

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

/** A tool's own limit from an exception table, or the budget every other tool keeps. */
function limitOf(exceptions: Record<string, { max: number }>, name: string, budget: number): number {
  // A Map, so a tool named like an Object.prototype member finds no exception.
  return new Map(Object.entries(exceptions)).get(name)?.max ?? budget;
}

function lintDescription(tool: ListedTool): Violation[] {
  const description = tool.description ?? "";
  if (description.trim() === "") return [violation({ rule: "description", tool, message: "has no description" })];
  const out: Violation[] = [];
  const max = limitOf(DESCRIPTION_EXCEPTIONS, tool.name, MAX_DESCRIPTION_CHARS);
  if (description.length > max) {
    const message = `description is ${description.length} chars, over ${max}`;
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
  const max = limitOf(OUTPUT_SCHEMA_EXCEPTIONS, tool.name, MAX_OUTPUT_SCHEMA_CHARS);
  if (size <= max) return [];
  const message = `outputSchema is ${size} chars, over ${max}`;
  return [violation({ rule: "output-schema-size", tool, message, field: "outputSchema" })];
}

/** One named property of a JSON Schema, with its path from the schema root and its description. */
interface SchemaProperty {
  path: string;
  name: string;
  description: string | undefined;
}

/** The parts of a JSON Schema node that name or nest properties; anything else is ignored. */
const schemaNode = z.object({
  description: z.unknown().optional(),
  properties: z.record(z.string(), z.json()).optional(),
  items: z.union([z.array(z.json()), z.json()]).optional(),
  anyOf: z.array(z.json()).optional(),
  oneOf: z.array(z.json()).optional(),
  allOf: z.array(z.json()).optional(),
  additionalProperties: z.json().optional(),
  prefixItems: z.array(z.json()).optional(),
  $defs: z.record(z.string(), z.json()).optional(),
});
type SchemaNode = z.infer<typeof schemaNode>;

/** The schemas a node nests under one path: union branches, array items, open-record values. */
function nestedSchemas(node: SchemaNode, path: string): [unknown, string][] {
  const branches = [node.anyOf, node.oneOf, node.allOf].flatMap((list) =>
    (list ?? []).map((branch): [unknown, string] => [branch, path]),
  );
  const items = [...(Array.isArray(node.items) ? node.items : [node.items]), ...(node.prefixItems ?? [])];
  // A schema Zod hoists into $defs (a reused or recursive one) is named there, not where it is used.
  const defs = Object.entries(node.$defs ?? {}).map(([name, def]): [unknown, string] => [def, `${path}.$defs.${name}`]);
  // An open record's keys are data (identifier schemes, custom-column keys); its values' properties are names.
  return [
    ...branches,
    ...defs,
    ...items.map((item): [unknown, string] => [item, `${path}[]`]),
    [node.additionalProperties, `${path}.*`],
  ];
}

/** Every named property of `schema` at any depth, each at its JSON path (`outputSchema.books[].book_id`). */
function propertiesOf(schema: unknown, path: string): SchemaProperty[] {
  const parsed = schemaNode.safeParse(schema);
  if (!parsed.success) return [];
  const own = Object.entries(parsed.data.properties ?? {}).flatMap(([name, child]) => {
    const at = `${path}.${name}`;
    const description = schemaNode.safeParse(child).data?.description;
    const text = typeof description === "string" ? description : undefined;
    return [{ path: at, name, description: text }, ...propertiesOf(child, at)];
  });
  return [...own, ...nestedSchemas(parsed.data, path).flatMap(([child, at]) => propertiesOf(child, at))];
}

const wireProperties = (tool: ListedTool): SchemaProperty[] => [
  ...propertiesOf(tool.inputSchema, "inputSchema"),
  ...propertiesOf(tool.outputSchema, "outputSchema"),
];

/** Every wire name is snake_case, at any depth of the input and output schemas. */
function lintSnakeCase(tool: ListedTool): Violation[] {
  return wireProperties(tool).flatMap(({ path, name }) =>
    SNAKE_CASE_NAME.test(name)
      ? []
      : [violation({ rule: "snake-case-name", tool, message: `${path} is not snake_case`, field: path })],
  );
}

/** A concept has one canonical wire name: `id` or `bookId` for a Book is a violation asking for book_id. */
function lintCanonicalNames(tool: ListedTool): Violation[] {
  return wireProperties(tool).flatMap(({ path, name }) => {
    const group = CONCEPTS.find((c) => c.spellings.includes(name));
    if (group === undefined) return [];
    const message = `${path} names a ${group.concept} as "${name}": call it ${group.canonical}`;
    return [violation({ rule: "one-name-per-concept", tool, message, field: path })];
  });
}

/** A banned wire name at any depth: `more` is a violation asking to name what the field counts. */
function lintBannedNames(tool: ListedTool): Violation[] {
  return wireProperties(tool).flatMap(({ path, name }) => {
    const fix = BANNED_WIRE_NAMES.get(name);
    if (fix === undefined) return [];
    return [
      violation({ rule: "banned-wire-name", tool, message: `${path} is a banned wire name: ${fix}`, field: path }),
    ];
  });
}

/** Descriptions say the wire name: no camelCase identifier in the tool's or a property's description. */
function lintCamelCaseDescriptions(tool: ListedTool): Violation[] {
  const described = [
    { path: "description", description: tool.description },
    ...wireProperties(tool).map(({ path, description }) => ({ path, description })),
  ];
  return described.flatMap(({ path, description }) => {
    const word = CAMEL_CASE_WORD.exec(description ?? "")?.[0];
    if (word === undefined) return [];
    const message = `the description at ${path} names "${word}": use the snake_case wire name`;
    return [violation({ rule: "camel-case-description", tool, message, field: path })];
  });
}

/**
 * The tools a host shows the model: MCP Apps hosts leave out a tool whose `_meta.ui.visibility`
 * does not include "model" (SEP-1865, "Visibility"), such as a Widget's app-only tool (#24). The
 * tool-selection eval offers its model the same list (#537), so both read one rule.
 */
export const modelFacingTools = (tools: ListedTool[]): ListedTool[] => modelVisible(tools);

/**
 * Characters of the `tools/list` result as JSON: what a host loads when it loads every tool. App-only
 * Widget tools are left out: the host never puts them in the model's context (#24).
 */
export function catalogSize(tools: ListedTool[]): number {
  return JSON.stringify({ tools: modelFacingTools(tools) }).length;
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
    ...lintSnakeCase(tool),
    ...lintCanonicalNames(tool),
    ...lintBannedNames(tool),
    ...lintCamelCaseDescriptions(tool),
  ]);
  const size = catalogSize(tools);
  const total: Violation[] =
    size > MAX_CATALOG_CHARS
      ? [{ rule: "catalog-size", tools: [], message: `tools/list is ${size} chars, over ${MAX_CATALOG_CHARS}` }]
      : [];
  return [...perTool, ...total];
}
