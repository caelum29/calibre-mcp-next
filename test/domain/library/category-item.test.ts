// Domain seam (#284, ADR-0039): categoryItemQuery, Calibre's exact search for one Category item, per
// Field, with quotes and backslashes escaped; a name that starts with `.`, which Calibre reads after
// `=` as a hierarchy, gets an anchored regex. The property reads each query back the way Calibre's
// tokenizer does (calibre 9.19.0, utils/search_query_parser.py, probed with calibre-debug on 2026-12-01).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { BookSnapshot } from "../../../src/domain/book/book.js";
import {
  carriersQuery,
  categoryItemQuery,
  itemNamesOf,
  type CategoryField,
} from "../../../src/domain/library/category-item.js";

describe("categoryItemQuery", () => {
  it.each<[CategoryField, string]>([
    ["tags", 'tags:"=Python"'],
    ["series", 'series:"=Python"'],
    ["publisher", 'publisher:"=Python"'],
    ["authors", 'authors:"=Python"'],
    ["#shelf", '#shelf:"=Python"'],
  ])("is the exact match of %s", (field, query) => {
    expect(categoryItemQuery(field, "Python")).toBe(query);
  });

  it("escapes quotes and backslashes, as exactTagQuery did", () => {
    expect(categoryItemQuery("tags", String.raw`a"b\c`)).toBe(String.raw`tags:"=a\"b\\c"`);
  });

  it("gives an anchored regex for .NET, its dot escaped for the regex and the backslash for the quotes", () => {
    expect(categoryItemQuery("tags", ".NET")).toBe(String.raw`tags:"~^\\.NET$"`);
  });

  it("escapes every regex character of a dot-name, then a quote", () => {
    expect(categoryItemQuery("series", '.a+b(c)"d')).toBe(String.raw`series:"~^\\.a\\+b\\(c\\)\"d$"`);
  });

  it("keeps the exact form for a name with a dot inside it", () => {
    expect(categoryItemQuery("tags", "python.web")).toBe('tags:"=python.web"');
  });
});

describe("carriersQuery", () => {
  it("is the item's exact search without a query", () => {
    expect(carriersQuery({ field: "tags", name: "Fiction" })).toBe('tags:"=Fiction"');
  });

  it("limits it to the Books a query finds, the query in parentheses of its own", () => {
    expect(carriersQuery({ field: "#shelf", name: "Crime" }, "id:3 or id:10")).toBe(
      '#shelf:"=Crime" and (id:3 or id:10)',
    );
  });
});

/** The quoted value of a query as Calibre's tokenizer reads it, or undefined when a quote ends it early. */
function calibreValue(query: string, field: string): string | undefined {
  const head = `${field}:"`;
  if (!query.startsWith(head) || !query.endsWith('"')) return undefined;
  const inner = query
    .slice(head.length, -1)
    .replaceAll(String.raw`\\`, "\u0001")
    .replaceAll(String.raw`\"`, "\u0002")
    .replaceAll(String.raw`\(`, "\u0003")
    .replaceAll(String.raw`\)`, "\u0004");
  if (inner.includes('"')) return undefined;
  return inner.replaceAll("\u0001", "\\").replaceAll("\u0002", '"').replaceAll("\u0003", "(").replaceAll("\u0004", ")");
}

const name = fc.string({
  minLength: 1,
  unit: fc.constantFrom("a", "B", ".", '"', "\\", "(", ")", "+", "*", "$", "^", "[", "]", " "),
});

describe("categoryItemQuery, as Calibre reads it back", () => {
  it("gives `=name` for any name that does not start with a dot", () => {
    fc.assert(
      fc.property(name, (given) => {
        fc.pre(!given.startsWith("."));
        expect(calibreValue(categoryItemQuery("tags", given), "tags")).toBe(`=${given}`);
      }),
    );
  });

  it("gives an anchored regex that matches only the name, in any case, for a dot-name", () => {
    fc.assert(
      fc.property(name, (rest) => {
        const given = `.${rest}`;
        const value = calibreValue(categoryItemQuery("#shelf", given), "#shelf");
        expect(value?.startsWith("~^")).toBe(true);
        const regex = new RegExp(value?.slice(1) ?? "(?!)", "i");
        expect([regex.test(given), regex.test(given.toUpperCase()), regex.test(`${given}x`)]).toEqual([
          true,
          true,
          false,
        ]);
      }),
    );
  });
});

const snapshot = (over: Partial<BookSnapshot>): BookSnapshot => ({
  id: 1,
  title: "T",
  authors: ["A One", "B Two"],
  lastModified: "2026-11-26T07:50:17+00:00",
  tags: ["x", "y"],
  rating: 0,
  languages: [],
  customFields: [
    { key: "#shelf", name: "Shelf", datatype: "text", value: "Desk" },
    { key: "#genres", name: "Genres", datatype: "text", value: ["SF", "Noir"] },
    { key: "#pages", name: "Pages", datatype: "int", value: 300 },
  ],
  ...over,
});

describe("itemNamesOf", () => {
  it.each<[CategoryField, string[]]>([
    ["tags", ["x", "y"]],
    ["authors", ["A One", "B Two"]],
    ["series", ["Holmes"]],
    ["publisher", ["Manning"]],
    ["#shelf", ["Desk"]],
    ["#genres", ["SF", "Noir"]],
    ["#pages", []],
    ["#absent", []],
  ])("names what the Book carries in %s", (field, names) => {
    const book = snapshot({ series: { name: "Holmes", index: 1 }, publisher: "Manning" });
    expect(itemNamesOf(book, field)).toEqual(names);
  });

  it("names nothing for a Book with no series, publisher or empty custom column", () => {
    const book = snapshot({ customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: null }] });
    expect([itemNamesOf(book, "series"), itemNamesOf(book, "publisher"), itemNamesOf(book, "#shelf")]).toEqual([
      [],
      [],
      [],
    ]);
  });
});
