import { describe, expect, it } from "vitest";
import type { Book } from "../../../src/domain/book/book.js";
import { storedFieldsOf } from "../../../src/domain/write/book-update.js";
import {
  describeContentServerWritesContract,
  REFUSAL_REASON,
  type WriteMethod,
  type WritesTarget,
} from "../../contracts/content-server-writes.contract.js";
import { aBook, aLibrary } from "../builders.js";
import { FakeContentServer } from "../fake-content-server.js";
import { testLibraryFake } from "../test-library-fake.js";

/** How many calls of each write method reached the fake. */
const SENT: Record<WriteMethod, (fake: FakeContentServer) => number> = {
  setFields: (fake) => fake.writes.length,
  addBook: (fake) => fake.uploads.length,
  deleteBooks: (fake) => fake.deletions.length,
  changeCategoryItem: (fake) => fake.itemChanges.length,
  addFormat: (fake) => fake.formatUploads.length,
  addDataFile: (fake) => fake.dataFileUploads.length,
  addSavedSearch: (fake) => fake.savedSearchChanges.filter(({ action }) => action === "add").length,
  removeSavedSearch: (fake) => fake.savedSearchChanges.filter(({ action }) => action === "remove").length,
  addVirtualLibrary: (fake) => fake.virtualLibraryChanges.filter(({ action }) => action === "add").length,
  renameVirtualLibrary: (fake) => fake.virtualLibraryChanges.filter(({ action }) => action === "rename").length,
  removeVirtualLibrary: (fake) => fake.virtualLibraryChanges.filter(({ action }) => action === "remove").length,
};

/** The fake as a contract target: it enters each failure state through failNext. */
function fakeTarget(): WritesTarget {
  const fake = testLibraryFake();
  const url = "http://localhost:8080";
  return {
    writes: fake,
    reads: fake,
    refuseNext: (method) =>
      fake.failNext(method, { code: "write_access_denied", retryable: false, url, reason: REFUSAL_REASON }),
    dropNext: (method) =>
      fake.failNext(method, { code: "write_unconfirmed", retryable: false, url }, { afterApplying: true }),
    sent: (method) => SENT[method](fake),
  };
}

describeContentServerWritesContract("FakeContentServer", () => Promise.resolve(fakeTarget()));

async function storedBook(fake: FakeContentServer, id: number): Promise<Book | undefined> {
  const read = await fake.book("test-library", id);
  return read.ok ? read.value : undefined;
}

describe("FakeContentServer lastModified (#290)", () => {
  it("is the time the test gives, in Calibre's form", async () => {
    const library = aLibrary({ id: "lib" });
    const fake = new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: "lib" },
      books: { lib: [aBook({ id: 1 })] },
      now: () => Date.UTC(2030, 0, 2, 3, 4, 5),
    });
    await fake.setFields({ libraryId: "lib", bookId: 1, changes: { title: "Dune" } });
    expect(await fake.book("lib", 1)).toMatchObject({ value: { lastModified: "2030-01-02T03:04:05.000+00:00" } });
  });

  it("moves again with each write", async () => {
    const fake = testLibraryFake();
    await fake.setFields({ libraryId: "test-library", bookId: 4, changes: { title: "One" } });
    const first = await storedBook(fake, 4);
    await fake.setFields({ libraryId: "test-library", bookId: 4, changes: { title: "Two" } });
    const second = await storedBook(fake, 4);
    expect(Date.parse(second?.lastModified ?? "")).toBeGreaterThan(Date.parse(first?.lastModified ?? ""));
  });

  it("moves though the answer of an applied write was lost", async () => {
    const fake = testLibraryFake();
    const before = await storedBook(fake, 7);
    const lost = { code: "write_unconfirmed", retryable: false, url: "http://x" } as const;
    fake.failNext("setFields", lost, { afterApplying: true });
    await fake.setFields({ libraryId: "test-library", bookId: 7, changes: { title: "A Carol" } });
    expect((await storedBook(fake, 7))?.lastModified).not.toBe(before?.lastModified);
  });

  it.each([
    [
      "set-fields",
      (fake: FakeContentServer) =>
        fake.setFields({ libraryId: "test-library", bookId: 8, changes: { title: "Other" } }),
    ],
    [
      "items",
      (fake: FakeContentServer) =>
        fake.changeCategoryItem("test-library", { action: "remove", field: "tags", item: "Romance" }),
    ],
  ])("stays when %s fails before it is applied", async (_, write) => {
    const fake = testLibraryFake();
    const before = await storedBook(fake, 8);
    const refused = { code: "write_access_denied", retryable: false, url: "http://x", reason: "no" } as const;
    fake.failNext("setFields", refused);
    fake.failNext("changeCategoryItem", refused);
    await write(fake);
    expect(await storedBook(fake, 8)).toEqual(before);
  });

  it.each([
    { title: "a merge", change: { action: "rename", field: "tags", item: "Romance", newName: "History" } as const },
    { title: "a remove", change: { action: "remove", field: "tags", item: "Romance" } as const },
  ])("moves on the Book $title of a Category item changed, and not on a Book without it", async ({ change }) => {
    const fake = testLibraryFake();
    const before = [await storedBook(fake, 8), await storedBook(fake, 4)];
    await fake.changeCategoryItem("test-library", change);
    const after = [await storedBook(fake, 8), await storedBook(fake, 4)];
    const moved = after.map((book, at) => book?.lastModified !== before[at]?.lastModified);
    expect(moved).toEqual([true, false]);
  });

  it("stays, and nothing else changes, when a Field name is unknown", async () => {
    const fake = testLibraryFake();
    const before = await storedBook(fake, 8);
    const result = await fake.setFields({
      libraryId: "test-library",
      bookId: 8,
      changes: { title: "Other", nosuchfield: "x" },
    });
    expect([result.ok, await storedBook(fake, 8)]).toEqual([false, before]);
  });

  // Calibre marks a Book dirty only when a stored value changes (Cache.set_field, v9.19.0)
  it("stays when set-fields writes the value the Book already holds", async () => {
    const fake = testLibraryFake();
    const before = await storedBook(fake, 8);
    await fake.setFields({ libraryId: "test-library", bookId: 8, changes: { authors: ["Jane Austen"] } });
    expect(await storedBook(fake, 8)).toEqual(before);
  });
});

describe("FakeContentServer set-fields in another case (#290)", () => {
  // the series and tags recordings: one item per name, whatever the case, in every Category Field
  it.each([
    { field: "tags", value: ["classic"], held: ["classic", "Epic"] },
    { field: "series", value: "dune", held: "dune" },
    { field: "publisher", value: "ace", held: "ace" },
    { field: "authors", value: ["frank herbert"], held: ["frank herbert", "Brian Herbert"] },
    { field: "#shelf", value: "desert", held: "desert" },
    { field: "#genre", value: ["sf"], held: ["sf", "Epic"] },
  ])("respells $field on a Book that was not written", async ({ field, value, held }) => {
    const library = aLibrary({ id: "lib" });
    const twins = [1, 2].map((id) =>
      aBook({
        id,
        tags: ["Classic", "Epic"],
        series: { name: "Dune", index: 4 },
        publisher: "Ace",
        authors: ["Frank Herbert", "Brian Herbert"],
        customFields: [
          { key: "#shelf", name: "Shelf", datatype: "text", value: "Desert" },
          { key: "#genre", name: "Genre", datatype: "text", value: ["SF", "Epic"] },
        ],
      }),
    );
    const info = { libraries: [library], defaultLibraryId: "lib" };
    const fake = new FakeContentServer({ info, books: { lib: twins } });
    await fake.setFields({ libraryId: "lib", bookId: 1, changes: { [field]: value } });
    const other = await fake.book("lib", 2);
    expect(other.ok && other.value && storedFieldsOf(other.value)[field]).toEqual(held);
  });
});

describe("FakeContentServer languages (#290)", () => {
  // the domain writes 639-3 codes only, so a name or a 639-1 code that reaches the fake shows as dropped
  it("keeps 639-3 codes alone, mapping no name and no 639-1 code", async () => {
    const fake = testLibraryFake();
    await fake.setFields({
      libraryId: "test-library",
      bookId: 5,
      changes: { languages: ["ukr", "English", "en", "mul", "xyzzy", "deu"] },
    });
    expect((await storedBook(fake, 5))?.languages).toEqual(["ukr", "deu"]);
  });
});

// ADR-0025: the write methods change the state the reads read, whichever part of the fake holds them.
describe("FakeContentServer reads after a write (ADR-0025)", () => {
  const library = aLibrary({ id: "lib" });
  const build = () =>
    new FakeContentServer({
      info: { libraries: [library], defaultLibraryId: "lib" },
      books: { lib: [aBook({ id: 1, title: "Dune", tags: ["Classic"] }), aBook({ id: 2, title: "Emma" })] },
      uploads: { "carol.epub": { title: "A Carol", authors: ["Charles Dickens"] } },
    });

  it("sees a Field set by set-fields", async () => {
    const fake = build();
    await fake.setFields({ libraryId: "lib", bookId: 1, changes: { title: "Dune Messiah" } });
    expect(await fake.book("lib", 1)).toMatchObject({ ok: true, value: { title: "Dune Messiah" } });
  });

  it("sees a Book that addBook added", async () => {
    const fake = build();
    await fake.addBook("lib", { name: "carol.epub", bytes: new Uint8Array() }, false);
    expect(await fake.book("lib", 3)).toMatchObject({ ok: true, value: { title: "A Carol", formats: ["EPUB"] } });
  });

  it("no longer sees a Book that deleteBooks removed", async () => {
    const fake = build();
    await fake.deleteBooks("lib", [2]);
    expect(await fake.book("lib", 2)).toEqual({ ok: true, value: undefined });
  });

  it("sees the tag a Category item change renamed", async () => {
    const fake = build();
    await fake.changeCategoryItem("lib", { action: "rename", field: "tags", item: "Classic", newName: "Epic" });
    expect(await fake.book("lib", 1)).toMatchObject({ ok: true, value: { tags: ["Epic"] } });
  });
});
