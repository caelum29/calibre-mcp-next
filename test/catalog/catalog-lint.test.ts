// The catalog lint itself: a clean fixture catalog passes, and each deliberately broken fixture
// tool makes exactly its rule fail, naming the tool and the field (issue #16, example 3).
import { describe, expect, it } from "vitest";
import { MAX_CATALOG_CHARS, lintCatalog, type ListedTool } from "./catalog-lint.js";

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

  it("fails a Book id named `id` in one tool and `bookId` in another, naming both tools", () => {
    const found = lintCatalog([aTool({ inputSchema: oneParam("id") }), reader({ inputSchema: oneParam("bookId") })]);
    expect(found).toEqual([
      {
        rule: "one-name-per-concept",
        tools: ["fx_find_books", "fx_read_book"],
        field: "Book id",
        message:
          'Book id is spelled several ways: "id" in fx_find_books; "bookId" in fx_read_book. Use one name everywhere.',
      },
    ]);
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

  it("fails an outputSchema over the size limit", () => {
    const properties = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`field${i}`, { type: "string" }]));
    expect(rules([aTool({ outputSchema: { type: "object", properties } }), reader()])).toEqual([
      "output-schema-size fx_find_books outputSchema",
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
