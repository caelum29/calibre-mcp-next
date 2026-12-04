// The catalog lint itself: a clean fixture catalog passes, and each deliberately broken fixture
// tool makes exactly its rule fail, naming the tool and the field (issue #16, example 3).
import { describe, expect, it } from "vitest";
import {
  DESCRIPTION_EXCEPTIONS,
  MAX_CATALOG_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_OUTPUT_SCHEMA_CHARS,
  OUTPUT_SCHEMA_EXCEPTIONS,
  lintCatalog,
  type ListedTool,
} from "./catalog-lint.js";

/** A tool that passes every rule; each test breaks one thing. */
function aTool(over: Partial<ListedTool> = {}): ListedTool {
  return {
    name: "fx_find_books",
    title: "Find books",
    description:
      "Find books by title or author. Use it when the user names a book. Not for reading a book: " +
      "use fx_read_book instead. When the library cannot be reached the result is an error.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Words to look for." } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    ...over,
  };
}

const reader = (over: Partial<ListedTool> = {}): ListedTool =>
  aTool({
    name: "fx_read_book",
    title: "Read a book",
    description:
      "Read a book I have. Use it when the user wants the text. Not for finding books: use " +
      "fx_find_books instead. A book that cannot be read is an error.",
    ...over,
  });

/** An input schema with one documented integer parameter named `name`. */
const oneParam = (name: string) => ({
  type: "object" as const,
  properties: { [name]: { type: "integer", description: "The Book." } },
});

/** An outputSchema of exactly `size` characters: `{"type":"object","description":""}` is 34 before the padding. */
const schemaOf = (size: number) => ({ type: "object", description: "x".repeat(size - 34) });

/** The output-schema-size violations of one tool named `name` with a schema of `size` characters. */
const sizeRule = (name: string, size: number) =>
  lintCatalog([aTool({ name, outputSchema: schemaOf(size) })])
    .filter((v) => v.rule === "output-schema-size")
    .map((v) => `${v.rule} ${v.tools.join("+")} ${v.field ?? ""}`.trim());

/** The description-length violations of one tool named `name` with a description of `size` characters. */
const lengthRule = (name: string, size: number) => {
  const base = aTool().description ?? "";
  return lintCatalog([aTool({ name, description: base + "x".repeat(size - base.length) }), reader()])
    .filter((v) => v.rule === "description-length")
    .map((v) => `${v.rule} ${v.tools.join("+")}`);
};

const rules = (tools: ListedTool[]) =>
  lintCatalog(tools).map((v) => `${v.rule} ${v.tools.join("+")} ${v.field ?? ""}`.trim());

describe("catalog lint", () => {
  it("passes a catalog that follows every rule", () => {
    expect(lintCatalog([aTool(), reader()])).toEqual([]);
  });

  it("fails a parameter with no description, naming the tool and the parameter", () => {
    const broken = aTool({ inputSchema: { type: "object", properties: { query: { type: "string" } } } });
    const [found] = lintCatalog([broken, reader()]);
    expect(found).toMatchObject({ rule: "param-description", tools: ["fx_find_books"], field: "query" });
    expect(found?.message).toBe('fx_find_books: parameter "query" has no description');
  });

  it("fails a camelCase Book id parameter twice: its casing, and the canonical name book_id", () => {
    const found = lintCatalog([aTool({ inputSchema: oneParam("bookId") }), reader()]);
    expect(found.map((v) => `${v.rule} ${v.field ?? ""}`)).toEqual([
      "snake-case-name inputSchema.bookId",
      "one-name-per-concept inputSchema.bookId",
    ]);
    expect(found[1]?.message).toContain("book_id");
  });

  it("fails a camelCase property nested in the output schema, naming its JSON path", () => {
    const outputSchema = {
      type: "object" as const,
      properties: { book: { type: "object", properties: { lastModified: { type: "string" } } } },
    };
    expect(rules([aTool({ outputSchema }), reader()])).toEqual([
      "snake-case-name fx_find_books outputSchema.book.lastModified",
    ]);
  });

  it("fails a bare id on the items of an output array, asking for book_id", () => {
    const outputSchema = {
      type: "object" as const,
      properties: { books: { type: "array", items: { type: "object", properties: { id: { type: "integer" } } } } },
    };
    const found = lintCatalog([aTool({ outputSchema }), reader()]);
    expect(found.map((v) => `${v.rule} ${v.field ?? ""}`)).toEqual(["one-name-per-concept outputSchema.books[].id"]);
    expect(found[0]?.message).toContain("book_id");
  });

  it("fails a Library parameter named library even when it is the only spelling in the catalog", () => {
    const found = lintCatalog([aTool({ inputSchema: oneParam("library") }), reader()]);
    expect(found.map((v) => `${v.rule} ${v.tools.join("+")} ${v.field ?? ""}`)).toEqual([
      "one-name-per-concept fx_find_books inputSchema.library",
    ]);
    expect(found[0]?.message).toContain("library_id");
  });

  it("fails a camelCase identifier in a parameter description", () => {
    const inputSchema = {
      type: "object" as const,
      properties: { query: { type: "string", description: "Words to look for; see maxLevel." } },
    };
    expect(rules([aTool({ inputSchema }), reader()])).toEqual([
      "camel-case-description fx_find_books inputSchema.query",
    ]);
  });

  it("fails a camelCase property of a schema hoisted into $defs", () => {
    const outputSchema = {
      type: "object" as const,
      properties: { book: { $ref: "#/$defs/book" } },
      $defs: { book: { type: "object", properties: { lastModified: { type: "string" } } } },
    };
    expect(rules([aTool({ outputSchema }), reader()])).toEqual([
      "snake-case-name fx_find_books outputSchema.$defs.book.lastModified",
    ]);
  });

  it("passes snake_case names at any depth, and leaves the keys of an open record alone", () => {
    const outputSchema = {
      type: "object" as const,
      properties: {
        library_id: { type: "string" },
        books: {
          type: "array",
          items: { type: "object", properties: { book_id: { type: "integer" }, total_chars: { type: "integer" } } },
        },
        identifiers: { type: "object", additionalProperties: { type: "string" } },
      },
    };
    const inputSchema = {
      type: "object" as const,
      properties: {
        book_id: { type: "integer", description: "The Book." },
        max_chars: { type: "integer", description: "Longest window." },
      },
    };
    expect(lintCatalog([aTool({ inputSchema, outputSchema }), reader()])).toEqual([]);
  });

  it("fails a parameter named more, naming what to call it instead (#148, #253)", () => {
    const found = lintCatalog([aTool({ inputSchema: oneParam("more") }), reader()]);
    expect(found).toEqual([
      {
        rule: "banned-wire-name",
        tools: ["fx_find_books"],
        field: "inputSchema.more",
        message:
          "fx_find_books: inputSchema.more is a banned wire name: name what it counts (#148), e.g. unlisted_count, total_capped",
      },
    ]);
  });

  it("fails more nested in the output schema, inside an object and inside array items", () => {
    const outputSchema = {
      type: "object" as const,
      properties: {
        page: { type: "object", properties: { more: { type: "integer" } } },
        hits: { type: "array", items: { type: "object", properties: { more: { type: "boolean" } } } },
      },
    };
    expect(rules([aTool({ outputSchema }), reader()])).toEqual([
      "banned-wire-name fx_find_books outputSchema.page.more",
      "banned-wire-name fx_find_books outputSchema.hits[].more",
    ]);
  });

  it("passes has_more and other names that only contain more", () => {
    const outputSchema = {
      type: "object" as const,
      properties: { has_more: { type: "boolean" }, more_info: { type: "string" }, unlisted_count: { type: "integer" } },
    };
    expect(lintCatalog([aTool({ outputSchema }), reader()])).toEqual([]);
  });

  it("fails a missing title and every annotation hint left unset", () => {
    expect(rules([aTool({ title: undefined, annotations: { readOnlyHint: true } }), reader()])).toEqual([
      "title fx_find_books",
      "annotations fx_find_books destructiveHint",
      "annotations fx_find_books idempotentHint",
      "annotations fx_find_books openWorldHint",
    ]);
  });

  it('fails "use X instead" naming a tool the catalog does not have', () => {
    const typo = aTool({ description: aTool().description?.replace("fx_read_book", "fx_read_books") });
    expect(rules([typo, reader()])).toEqual(["unknown-tool fx_find_books fx_read_books"]);
  });

  it('fails "use X instead" naming a word that is no tool at all', () => {
    const vague = aTool({
      description: aTool().description?.replace("use fx_read_book instead", "use search instead"),
    });
    expect(rules([vague, reader()])).toEqual(["unknown-tool fx_find_books search"]);
  });

  it("lets a description name the tool's own snake_case parameters", () => {
    const own = aTool({
      description: `${aTool().description ?? ""} Pass fx_book_id from a search.`,
      inputSchema: { type: "object", properties: { fx_book_id: { type: "integer", description: "The Book." } } },
    });
    expect(lintCatalog([own, reader()])).toEqual([]);
  });

  it("fails a description without when-to-use, when-not, instead or failure wording", () => {
    expect(rules([aTool({ description: "Find books by title or author." }), reader()])).toEqual([
      "when-to-use fx_find_books",
      "when-not fx_find_books",
      "instead fx_find_books",
      "failure fx_find_books",
    ]);
  });

  it("fails a first sentence in code words rather than user words", () => {
    const description = `Returns \`bookIds\` for fx_query. ${aTool().description ?? ""}`;
    expect(rules([aTool({ description }), reader()]).filter((r) => r.startsWith("first-sentence"))).toEqual([
      "first-sentence fx_find_books",
      "first-sentence fx_find_books",
    ]);
  });

  it("fails a missing description, and one over the length limit", () => {
    const long = `${aTool().description ?? ""} ${"More words. ".repeat(90)}`;
    expect(rules([aTool({ description: "" }), reader()])).toEqual(["description fx_find_books"]);
    expect(rules([aTool({ description: long }), reader()])).toEqual(["description-length fx_find_books"]);
  });

  // ADR-0008, decided with Artem on 2026-12-04 (#350): only the exception table lets a description past the limit.
  it("lets a tool of the description exception table past the limit up to its own limit, and no other tool", () => {
    const { max } = DESCRIPTION_EXCEPTIONS.calibre_update_books;
    expect([
      lengthRule("calibre_update_books", max),
      lengthRule("calibre_update_books", max + 1),
      lengthRule("fx_find_books", MAX_DESCRIPTION_CHARS + 1),
    ]).toEqual([[], ["description-length calibre_update_books"], ["description-length fx_find_books"]]);
  });

  it("fails an outputSchema over the size limit", () => {
    const properties = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field${i}`, { type: "string" }]));
    expect(rules([aTool({ outputSchema: { type: "object", properties } }), reader()])).toEqual([
      "output-schema-size fx_find_books outputSchema",
    ]);
  });

  // ADR-0010, decided with Artem on 2026-11-30 (#244): only the exception table lets a tool past the budget.
  it("lets a tool of the exception table past the budget up to its own limit, and no other tool", () => {
    const { max } = OUTPUT_SCHEMA_EXCEPTIONS.calibre_update_books;
    expect([
      sizeRule("calibre_update_books", max),
      sizeRule("calibre_update_books", max + 1),
      sizeRule("fx_find_books", MAX_OUTPUT_SCHEMA_CHARS + 1),
    ]).toEqual([
      [],
      ["output-schema-size calibre_update_books outputSchema"],
      ["output-schema-size fx_find_books outputSchema"],
    ]);
  });

  it("fails a catalog whose tools/list is over the size cap", () => {
    const many = Array.from({ length: Math.ceil(MAX_CATALOG_CHARS / 400) }, (_, i) =>
      aTool({
        name: `fx_find_books_${i}`,
        description: aTool().description?.replace("fx_read_book", `fx_find_books_${i + 1}`),
      }),
    );
    expect(rules(many).at(-1)).toBe("catalog-size");
  });
});
