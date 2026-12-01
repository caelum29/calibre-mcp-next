// Use-case seam (#246): calibre_update_books sets Fields to one value for every Book of the
// Selection, over FakeContentServer, a fake Signer and a fixed clock, as #243's tests do. The
// Preview lists per Book only the Fields that change (no phantom diffs, old #202); Apply writes only
// those. calibre_update_book's Field rules hold: a bare-year pubdate is pinned to 1 January (#423), a
// custom column the Library lacks or a long-text one is refused before any write. Examples 1 to 4.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const url = "http://localhost:8080";
const LIB = "test-library";

const SHELF: CustomField = { key: "#shelf", name: "Shelf", datatype: "text", value: null };
const NOTES: CustomField = { key: "#notes", name: "Notes", datatype: "comments", value: null };

const book = (id: number, over: Partial<Book> = {}): Book =>
  aBook({
    id,
    title: `Title ${id}`,
    authors: [`Author ${id}`],
    lastModified: "2026-11-26T07:50:17+00:00",
    customFields: [{ ...SHELF }, { ...NOTES }],
    ...over,
  });

function shelf(books: Book[], matches: Record<string, number[]> = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: matches },
  });
}

/** Example 1: Books 1 to 3, Book 2 already published by O'Reilly. */
const exampleOne = () => shelf([book(1), book(2, { publisher: "O'Reilly" }), book(3, { publisher: "Manning" })]);

const run = (server: FakeContentServer, request: UpdateBooksRequest) =>
  updateBooks(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server }),
      signer: new FakeSigner(),
      clock: { now: () => NOW },
      settings: { serverUrl: url },
    },
    request,
  );

async function confirmed(server: FakeContentServer, request: UpdateBooksRequest) {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return run(server, { ...request, confirmation: { token: preview.value.confirmation, accepted: true } });
}

const stored = async (server: FakeContentServer, id: number) => {
  const found = await server.book(LIB, id);
  return found.ok ? found.value : undefined;
};

const oreilly: UpdateBooksRequest = { ids: [1, 2, 3], fields: { publisher: "O'Reilly" } };

describe("updateBooks with Fields: the Preview", () => {
  it("lists 2 changes and 1 unchanged Book for publisher O'Reilly (example 1)", async () => {
    const server = exampleOne();
    const result = await run(server, oreilly);
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "preview",
        books: [
          { id: 1, fields: [{ field: "publisher", before: null, after: "O'Reilly" }] },
          { id: 3, fields: [{ field: "publisher", before: "Manning", after: "O'Reilly" }] },
        ],
        unchanged: [2],
      },
    });
    expect(server.writes).toEqual([]);
  });

  it("lists per Book only the Fields that change", async () => {
    const server = shelf([book(1, { publisher: "P" }), book(2, { series: { name: "S", index: 3 } })]);
    const result = await run(server, { ids: [1, 2], fields: { publisher: "P", series: "S" } });
    expect(result.ok && result.value.outcome === "preview" && result.value.books.map((b) => b.fields)).toEqual([
      [{ field: "series", before: null, after: "S" }],
      [{ field: "publisher", before: null, after: "P" }],
    ]);
  });

  it("shows no Field diff on a Book whose tags alone change", async () => {
    const result = await run(shelf([book(1)]), { ids: [1], addTags: ["x"] });
    expect(result.ok && result.value.outcome === "preview" && result.value.books[0]?.fields).toBeUndefined();
  });

  it("reads a value Calibre stores another way as unchanged: languages by code in any case, the same day", async () => {
    const server = shelf([book(1, { languages: ["eng"], published: "2020-01-01T00:00:00+00:00", rating: 4 })]);
    const result = await run(server, { ids: [1], fields: { languages: ["ENG"], pubdate: "2020", rating: 4 } });
    expect(result).toEqual({
      ok: true,
      value: { outcome: "nothing_to_change", libraryId: LIB, unchanged: [1], notFound: [] },
    });
  });

  it("refuses title with invalid_input before anything is read or written (example 2)", async () => {
    const server = exampleOne();
    expect(await run(server, { ids: [1, 2], fields: { title: "X" } })).toEqual(
      err({ code: "invalid_input", reason: "single_book_fields", fields: ["title"] }),
    );
    expect([server.searches, server.writes]).toEqual([[], []]);
  });

  it("refuses tags together with add_tags, nothing written (example 3)", async () => {
    const server = exampleOne();
    expect(await run(server, { ids: [1], fields: { tags: ["a"] }, addTags: ["b"] })).toEqual(
      err({ code: "invalid_input", reason: "tags_with_tag_operations" }),
    );
    expect(server.writes).toEqual([]);
  });

  it("refuses a custom column the Library lacks, naming the Library and its columns, nothing written", async () => {
    const server = exampleOne();
    expect(await run(server, { ids: [1, 2], fields: { customFields: { "#genre": "SF" } } })).toEqual(
      err({
        code: "invalid_input",
        reason: "unknown_custom_field",
        unknown: ["#genre"],
        known: ["#shelf"],
        libraryId: LIB,
      }),
    );
    expect(server.writes).toEqual([]);
  });

  it("refuses a long-text custom column, as calibre_update_book does", async () => {
    const result = await run(exampleOne(), { ids: [1], fields: { customFields: { "#notes": "<p>x</p>" } } });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_input", unknown: ["#notes"] } });
  });

  it("shows a custom column's change, before and after", async () => {
    const server = shelf([book(1), book(2, { customFields: [{ ...SHELF, value: "Desk" }, { ...NOTES }] })]);
    const result = await run(server, { ids: [1, 2], fields: { customFields: { "#shelf": "Desk" } } });
    expect(result).toMatchObject({
      ok: true,
      value: { books: [{ id: 1, fields: [{ field: "#shelf", before: null, after: "Desk" }] }], unchanged: [2] },
    });
  });

  it("says a tags replace drops every other tag, and writes its tags in the Library's spelling (ADR-0039)", async () => {
    const server = shelf([book(1, { tags: ["Python", "old"] }), book(2, { tags: [] })]);
    const result = await run(server, { ids: [1, 2], fields: { tags: ["python", "new"] } });
    expect(result).toMatchObject({
      ok: true,
      value: {
        replacesTags: true,
        books: [
          { id: 1, tags: { before: ["Python", "old"], after: ["Python", "new"] } },
          { id: 2, tags: { before: [], after: ["Python", "new"] } },
        ],
      },
    });
  });

  it("does not warn of a tags replace when the call has none", async () => {
    const result = await run(exampleOne(), oreilly);
    expect(result.ok && result.value.outcome === "preview" && result.value.replacesTags).toBeFalsy();
  });

  it("lists a search Selection's Field changes too", async () => {
    const server = shelf([book(1), book(2, { publisher: "O'Reilly" })], { "tags:x": [1, 2] });
    const result = await run(server, { query: "tags:x", fields: { publisher: "O'Reilly" } });
    expect(result).toMatchObject({
      ok: true,
      value: { found: 2, unchangedCount: 1, books: [{ id: 1, fields: [{ field: "publisher" }] }] },
    });
  });
});

describe("updateBooks with Fields: Apply", () => {
  it("stores pubdate 2020 as 2020-01-01 on each Book (example 4)", async () => {
    const server = shelf([book(1), book(2, { published: "1999-05-17T00:00:00+00:00" })]);
    await confirmed(server, { ids: [1, 2], fields: { pubdate: "2020" } });
    expect([(await stored(server, 1))?.published, (await stored(server, 2))?.published]).toEqual([
      "2020-01-01T00:00:00+00:00",
      "2020-01-01T00:00:00+00:00",
    ]);
  });

  it("writes each changed Book once with only the Fields that change for it, and none for an unchanged one", async () => {
    const server = shelf([book(1, { publisher: "P" }), book(2, { publisher: "P", series: { name: "S", index: 1 } })]);
    await confirmed(server, { ids: [1, 2], fields: { publisher: "P", series: "S" } });
    expect(server.writes.map(({ bookId, changes }) => ({ bookId, changes }))).toEqual([
      { bookId: 1, changes: { series: "S" } },
    ]);
  });

  it("writes tags and Fields of one Book in one set-fields", async () => {
    const server = shelf([book(1, { tags: ["a"] })]);
    await confirmed(server, { ids: [1], addTags: ["b"], fields: { rating: 5 } });
    expect(server.writes.map((w) => w.changes)).toEqual([{ tags: ["a", "b"], rating: 5 }]);
  });

  it("reports each applied Book with its Field diff", async () => {
    const result = await confirmed(exampleOne(), oreilly);
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "updated",
        books: [
          { id: 1, outcome: "applied", fields: [{ field: "publisher", after: "O'Reilly" }] },
          { id: 2, outcome: "unchanged" },
          { id: 3, outcome: "applied", fields: [{ field: "publisher", before: "Manning" }] },
        ],
      },
    });
  });

  it("sets a custom column on each Book", async () => {
    const server = shelf([book(1), book(2)]);
    await confirmed(server, { ids: [1, 2], fields: { customFields: { "#shelf": "Desk" } } });
    expect((await stored(server, 2))?.customFields.find((c) => c.key === "#shelf")?.value).toBe("Desk");
  });

  it("confirms a write whose answer was lost by one read of the Book's Fields (ADR-0027)", async () => {
    const server = exampleOne();
    const preview = await run(server, oreilly);
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error("no Preview");
    const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await run(server, {
      ...oreilly,
      confirmation: { token: preview.value.confirmation, accepted: true },
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        books: [{ id: 1, outcome: "applied", confirmedByReRead: true }, { id: 2 }, { id: 3, outcome: "applied" }],
      },
    });
  });

  it("refuses a Confirmation issued for another value of the Field", async () => {
    const server = exampleOne();
    const preview = await run(server, oreilly);
    if (!preview.ok || preview.value.outcome !== "preview") throw new Error("no Preview");
    const other = { ...oreilly, fields: { publisher: "Manning" } };
    expect(
      await run(server, { ...other, confirmation: { token: preview.value.confirmation, accepted: true } }),
    ).toEqual(err({ code: "confirmation_invalid", reason: "other_call" }));
    expect(server.writes).toEqual([]);
  });
});

// ADR-0039 (#284) replaces Artem's decision on PR #277: a whole tag list is written in the Library's
// spelling, so it never renames a tag on a Book outside the Selection.
describe("updateBooks with a tags replace that gives a tag in another case", () => {
  it("writes the Library's spelling, and the tag on a Book outside the Selection stays as it was", async () => {
    const server = shelf([book(1, { tags: [] }), book(9, { tags: ["Python", "web"] })], { 'tags:"=python"': [9] });
    await confirmed(server, { ids: [1], fields: { tags: ["python"] } });
    expect([server.writes.map((w) => w.changes), (await stored(server, 9))?.tags]).toEqual([
      [{ tags: ["Python"] }],
      ["Python", "web"],
    ]);
  });
});

describe("updateBooks with languages by name (#283)", () => {
  it("reads languages English over a Book with eng as unchanged", async () => {
    const server = shelf([book(1, { languages: ["eng"] }), book(2, { languages: ["ukr"] })]);
    const result = await run(server, { ids: [1, 2], fields: { languages: ["English"] } });
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "preview",
        books: [{ id: 2, fields: [{ field: "languages", before: ["ukr"], after: ["eng"] }] }],
        unchanged: [1],
      },
    });
  });
});
