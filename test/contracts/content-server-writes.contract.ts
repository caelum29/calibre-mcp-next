// What the ContentServerWrites port promises, stated once and run against two targets (ADR-0025):
// FakeContentServer and the real adapter over the replay server. The scenarios are the writes #31
// recorded on a copy of the Test library: Book 3's tags set to ["probe"], the probe EPUB added as
// Book 22 and then refused as a duplicate, Book 22 removed, and Book 99, which never existed, "removed". The failure cases of every write method (#33): Calibre
// refuses it (403) and the connection drops after the request. Each target enters those states its
// own way: the fake through failNext, the adapter through the 403 recording and the replay drop.
// #489 adds the file steps of a Book merge: a Format added (and one the Book has, replaced), a Data file
// added (and one of the same name, overwritten, and one in a folder), and a cover set on Book 9.
import { describe, expect, it } from "vitest";
import type { ContentServer, ContentServerWrites } from "../../src/app/ports/content-server.js";
import type { Book } from "../../src/domain/book/book.js";
import type { CategoryItemChange } from "../../src/domain/write/category-item-change.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import type { Result } from "../../src/domain/kernel/result.js";
import { BOOK_IDS, CASE_ONLY_TAGS, PROBE_EPUB } from "../fakes/record-targets.js";
import { CASE_ONLY_SERIES } from "../fakes/record-targets.js";
import { MIXED_LANGUAGES } from "../fakes/record-targets.js";
import { COVER_PNG, ERRATA_COPY, RENAMED_ERRATA } from "../fakes/record-targets/book-file-writes.js";
import { LONG_AUTHOR_SORT } from "../fakes/record-targets/writes.js";
import type { FormatSize } from "../../src/domain/book/book-files.js";

/** Calibre's reason in the 403 the read-only server sent (#31 recording). */
export const REFUSAL_REASON = "Anonymous users are not allowed to make changes";

/** The file the recorder added: Calibre reads Write Probe by Probe Author from it. */
export const PROBE_FILE = { name: "write-probe.epub", bytes: PROBE_EPUB };

/** A write method of the port. */
export type WriteMethod = keyof ContentServerWrites;

/** Every write method, so a new one cannot miss the failure cases. */
export const WRITE_METHODS = [
  "setFields",
  "addBook",
  "deleteBooks",
  "changeCategoryItem",
  "addFormat",
  "addDataFile",
  "addSavedSearch",
  "removeSavedSearch",
  "addVirtualLibrary",
  "renameVirtualLibrary",
  "removeVirtualLibrary",
] as const satisfies readonly WriteMethod[];

/** One target of the suite: its write port, and how it enters each failure state. */
export interface WritesTarget {
  writes: ContentServerWrites;
  /** The read port over the same Library, to see what a write did to another Book (#245). */
  reads: Pick<ContentServer, "bookSummaries" | "search">;
  /** Calibre refuses the next write of `method` with HTTP 403 and {@link REFUSAL_REASON}. */
  refuseNext(method: WriteMethod): void;
  /** The next write of `method` reaches Calibre, and its connection drops before any answer. */
  dropNext(method: WriteMethod): void;
  /** How many writes of `method` reached the Content Server. */
  sent(method: WriteMethod): number;
}

/** One call of each write method, on the Test library. */
const CALLS: Record<WriteMethod, (writes: ContentServerWrites) => Promise<Result<unknown, ContentServerError>>> = {
  setFields: (writes) => writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } }),
  addBook: (writes) => writes.addBook("test-library", PROBE_FILE, false),
  deleteBooks: (writes) => writes.deleteBooks("test-library", [22]),
  changeCategoryItem: (writes) =>
    writes.changeCategoryItem("test-library", { action: "remove", field: "tags", item: "Textbook" }),
  addFormat: (writes) => writes.addFormat({ libraryId: "test-library", bookId: 10, format: "EPUB", bytes: PROBE_EPUB }),
  addDataFile: (writes) =>
    writes.addDataFile({ libraryId: "test-library", bookId: 21, name: "errata.txt", bytes: ERRATA_COPY }),
  addSavedSearch: (writes) => writes.addSavedSearch("test-library", { name: "Probe", expression: 'tags:"=Fantasy"' }),
  removeSavedSearch: (writes) => writes.removeSavedSearch("test-library", "Probe"),
  addVirtualLibrary: (writes) =>
    writes.addVirtualLibrary("test-library", { name: "Probe", expression: "tags:History", replace: true }),
  renameVirtualLibrary: (writes) => writes.renameVirtualLibrary("test-library", "Probe", "Probe renamed"),
  removeVirtualLibrary: (writes) => writes.removeVirtualLibrary("test-library", "Probe renamed"),
};

// #500, the story #497 recorded on a `Probe` Virtual library: a refusal is Calibre's own words
const refusedWith = (reason: string) => ({
  ok: false,
  error: { code: "server_error", retryable: false, status: 200, reason },
});
const addProbe = (writes: ContentServerWrites, expression: string, replace: boolean) =>
  writes.addVirtualLibrary("test-library", { name: "Probe", expression, replace });

/** Each Format of an answer by name, with its size. */
const sizesOf = (result: Result<FormatSize[], ContentServerError>): Record<string, number> | ContentServerError =>
  result.ok ? Object.fromEntries(result.value.map(({ format, size }) => [format, size])) : result.error;

/** One recorded `items` change: how many Books Calibre counts, and what each Book read after it holds. */
interface ItemCase {
  title: string;
  change: CategoryItemChange;
  changed: number;
  after: Record<number, { has: string; lacks?: string }>;
}

const FEDERALISTS = ["Alexander Hamilton", "John Jay", "James Madison"];

/** One recorded `author_sort` write (#634) and the author sort Calibre stores, "" when it is empty. */
interface SortCase {
  title: string;
  id: number;
  /** The write recorded right before it, which it needs to be a change. */
  given?: Record<string, string | string[]>;
  changes: Record<string, string | string[]>;
  stored: string;
}

const SORT_CASES: SortCase[] = [
  { title: "stores a sort sent alone", id: 3, changes: { author_sort: "Probe, Sort" }, stored: "Probe, Sort" },
  { title: "stores a sort over a hand-set one", id: 4, changes: { author_sort: "Probe, Sort" }, stored: "Probe, Sort" },
  {
    title: "stores a sort sent after new authors",
    id: 4,
    changes: { authors: ["Alexander Hamilton", "John Jay"], author_sort: "Sent after authors" },
    stored: "Sent after authors",
  },
  {
    title: "loses a sort sent before new authors, computing it again",
    id: 4,
    given: { authors: ["Alexander Hamilton", "John Jay"], author_sort: "Sent after authors" },
    changes: { author_sort: "Sent before authors", authors: FEDERALISTS },
    stored: "Hamilton, Alexander & Jay, John & Madison, James",
  },
  {
    title: "keeps a hand-set sort when the authors sent are the ones held",
    id: 4,
    changes: { authors: FEDERALISTS },
    stored: "Hamilton, Alexander",
  },
  {
    title: "computes the sort again for authors in another order",
    id: 4,
    changes: { authors: ["John Jay", "Alexander Hamilton", "James Madison"] },
    stored: "Jay, John & Hamilton, Alexander & Madison, James",
  },
  { title: "clears the sort for an empty string", id: 4, changes: { author_sort: "" }, stored: "" },
  { title: "clears the sort for only spaces", id: 4, changes: { author_sort: "   " }, stored: "" },
  {
    title: "does not compute a cleared sort again on a write of another Field",
    id: 4,
    given: { author_sort: "" },
    changes: { tags: ["sort-probe"] },
    stored: "",
  },
  {
    title: "keeps an ampersand as an ordinary character",
    id: 4,
    changes: { author_sort: "Jay, John & Hamilton, Alexander &Co" },
    stored: "Jay, John & Hamilton, Alexander &Co",
  },
  { title: "stores a long sort whole", id: 4, changes: { author_sort: LONG_AUTHOR_SORT }, stored: LONG_AUTHOR_SORT },
  {
    title: "stores a line break as one space",
    id: 4,
    changes: { author_sort: "Line one\nLine two" },
    stored: "Line one Line two",
  },
  {
    title: "trims the ends and stores a run of spaces as one",
    id: 4,
    changes: { author_sort: "  Spaced,   Out  " },
    stored: "Spaced, Out",
  },
];

const renameTag = (item: string, newName: string) => ({ action: "rename", field: "tags", item, newName }) as const;

const ITEM_CASES: ItemCase[] = [
  {
    title: "renames a tag on every Book that has it",
    change: renameTag("Open license", "Open licence"),
    changed: 4,
    after: Object.fromEntries([12, 13, 14, 15].map((id) => [id, { has: "Open licence", lacks: "Open license" }])),
  },
  {
    title: "merges a tag into one the Library has, counting only the Books that had the old one",
    change: renameTag("Science fiction", "Fantasy"),
    changed: 1,
    after: { 9: { has: "Fantasy", lacks: "Science fiction" }, 11: { has: "Fantasy" } },
  },
  {
    title: "keeps the Library's spelling of the tag it merges into",
    change: renameTag("Romance", "history"),
    changed: 1,
    after: { 4: { has: "History", lacks: "history" }, 8: { has: "History", lacks: "Romance" } },
  },
  {
    title: "removes a tag from every Book that has it",
    change: { action: "remove", field: "tags", item: "Textbook" },
    changed: 3,
    after: {
      12: { has: "Mathematics", lacks: "Textbook" },
      13: { has: "Mathematics", lacks: "Textbook" },
      14: { has: "Computer science", lacks: "Textbook" },
    },
  },
  {
    title: "renames a tag only on the Books a search finds",
    change: { ...renameTag("Fiction", "Novel"), query: 'tags:"=Christmas"' },
    changed: 1,
    after: { 7: { has: "Novel", lacks: "Fiction" }, 8: { has: "Fiction", lacks: "Novel" } },
  },
  {
    // why the use-case sends no query with a change of case (ADR-0039)
    title: "changes the case of a tag on every Book though a search finds and counts one",
    change: { ...renameTag("Mathematics", "mathematics"), query: "id:12" },
    changed: 1,
    after: { 12: { has: "mathematics", lacks: "Mathematics" }, 13: { has: "mathematics", lacks: "Mathematics" } },
  },
  {
    title: "changes the case of a tag without a search",
    change: renameTag("Politics", "politics"),
    changed: 1,
    after: { 4: { has: "politics", lacks: "Politics" } },
  },
  {
    title: "renames a custom column's value",
    change: { action: "rename", field: "#shelf", item: "Detective shelf", newName: "Crime shelf" },
    changed: 2,
    after: {
      3: { has: "Crime shelf" },
      10: { has: "Crime shelf", lacks: "Detective shelf" },
      11: { has: "Quarantine" },
    },
  },
];

/** One recorded rename of an author (#360): how many Books Calibre counts, and each read Book's authors after it. */
interface AuthorCase {
  title: string;
  /** Authors set through set-fields first, Book by Book, as the recorded story set them (#370). */
  given?: { id: number; authors: string[] }[];
  change: CategoryItemChange;
  changed: number;
  /** The Books read after it, as the recording names them. */
  read: number[];
  after: Record<number, string[]>;
}

const renameAuthor = (item: string, newName: string, query?: string): CategoryItemChange => ({
  action: "rename",
  field: "authors",
  item,
  newName,
  ...(query !== undefined && { query }),
});

const AUTHOR_CASES: AuthorCase[] = [
  {
    title: "renames the first author of a Book",
    change: renameAuthor("Александр Пушкин", "Alexander Pushkin"),
    changed: 1,
    read: [5, 8],
    after: { 5: ["Alexander Pushkin"], 8: ["Jane Austen"] },
  },
  {
    title: "renames a later author in its place",
    change: renameAuthor("James Madison", "J. Madison"),
    changed: 1,
    read: [4, 14],
    after: {
      4: ["Alexander Hamilton", "John Jay", "J. Madison"],
      14: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
    },
  },
  {
    title: "merges an author into one its Book has, which takes the merged author's place",
    change: renameAuthor("Julie Sussman", "Harold Abelson"),
    // Books 14, 17 and 18: Calibre counts every Book with the item
    changed: 3,
    read: [13, 14],
    after: { 13: ["Mine Çetinkaya-Rundel", "Johanna Hardin"], 14: ["Gerald Jay Sussman", "Harold Abelson"] },
  },
  {
    title: "changes the case of an author on every Book though a search finds and counts one",
    change: renameAuthor("Arthur Conan Doyle", "arthur conan doyle", "id:3"),
    changed: 1,
    read: [3, 8, 10],
    after: { 3: ["arthur conan doyle"], 8: ["Jane Austen"], 10: ["arthur conan doyle"] },
  },
  {
    title: "renames an author only on the Books a search finds",
    change: renameAuthor("arthur conan doyle", "A. C. Doyle", "id:10"),
    changed: 1,
    // Book 3 keeps the old author, in the case the story gave it before
    read: [3, 7, 10],
    after: { 7: ["Charles Dickens"], 10: ["A. C. Doyle"] },
  },
  // #370: a merge whose search leaves Book 13 with the merged author, so Calibre writes Book 14 through set_field
  {
    title: "merges an author on the Books a search finds, keeping the target where it stood before the merged one",
    given: [
      { id: 13, authors: ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"] },
      { id: 14, authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"] },
    ],
    change: renameAuthor("Julie Sussman", "Harold Abelson", "id:14"),
    changed: 1,
    read: [13, 14, 15],
    after: {
      13: ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"],
      14: ["Harold Abelson", "Gerald Jay Sussman"],
      15: ["Sam Williams"],
    },
  },
  {
    title: "merges an author on the Books a search finds, putting the target in the merged one's place before it",
    given: [
      { id: 13, authors: ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"] },
      { id: 14, authors: ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"] },
      { id: 17, authors: ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"] },
      { id: 18, authors: ["Julie Sussman", "Gerald Jay Sussman", "Harold Abelson"] },
    ],
    change: renameAuthor("Julie Sussman", "Harold Abelson", 'authors:"=Gerald Jay Sussman"'),
    // Books 14, 17 and 18 have Gerald Jay Sussman
    changed: 3,
    read: [11, 13, 14],
    after: {
      11: ["Lewis Carroll"],
      13: ["Mine Çetinkaya-Rundel", "Johanna Hardin", "Julie Sussman"],
      14: ["Harold Abelson", "Gerald Jay Sussman"],
    },
  },
];

/** The items of one Field of a Book: its tags, or the one value of a custom column. */
function itemsOf(book: Pick<Book, "tags" | "customFields">, field: string): string[] {
  if (field === "tags") return book.tags;
  const value = book.customFields.find(({ key }) => key === field)?.value;
  return typeof value === "string" ? [value] : [];
}

/** When each of these Books was last modified, by id. */
async function modifiedTimes(reads: WritesTarget["reads"], ids: number[]): Promise<Map<number, number>> {
  const books = await reads.bookSummaries("test-library", ids);
  return new Map((books.ok ? books.value : []).map((book) => [book.id, Date.parse(book.lastModified)]));
}

/** Per Book of `after`: 1 when its lastModified moved later than `before`, 0 when it is the same. */
const moves = (before: Map<number, number>, after: Map<number, number>): [number, number][] =>
  [...after].map(([id, time]) => [id, Math.sign(time - (before.get(id) ?? Number.NaN))]);

export function describeContentServerWritesContract(
  name: string,
  makeTarget: (server?: "author-sort") => Promise<WritesTarget>,
): void {
  describe(`ContentServerWrites contract: ${name}`, () => {
    it("sets a Field and answers with the Book's Fields as stored, the Field replaced whole", async () => {
      const result = await (
        await makeTarget()
      ).writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } });
      expect(result).toMatchObject({
        ok: true,
        value: {
          title: "The Adventures of Sherlock Holmes",
          authors: ["Arthur Conan Doyle"],
          tags: ["probe"],
          series: "Sherlock Holmes",
          series_index: 1,
          rating: 5,
          languages: ["eng"],
          identifiers: { gutenberg: "1661" },
          pubdate: "1892-10-14T00:00:00+00:00",
          "#shelf": "Detective shelf",
        },
      });
    });

    // #634 recordings, on a write server of their own: they start from the Test library's sorts
    it.each(SORT_CASES)("$title", async ({ id, given, changes, stored }) => {
      const { writes } = await makeTarget("author-sort");
      const write = (sent: Record<string, string | string[]>) =>
        writes.setFields({ libraryId: "test-library", bookId: id, changes: sent });
      if (given) await write(given);
      const result = await write(changes);
      // an empty sort is left out of Calibre's answer, and is null in the fake's
      expect(result.ok && (result.value["author_sort"] ?? "")).toBe(stored);
    });

    it("adds a new file as the next Book, with the title and authors Calibre read from it", async () => {
      const result = await (await makeTarget()).writes.addBook("test-library", PROBE_FILE, false);
      expect(result).toEqual({
        ok: true,
        value: { added: true, bookId: 22, title: "Write Probe", authors: ["Probe Author"] },
      });
    });

    it("adds nothing the second time, naming the Book with the same title and authors", async () => {
      const { writes } = await makeTarget();
      await writes.addBook("test-library", PROBE_FILE, false);
      const again = await writes.addBook("test-library", PROBE_FILE, false);
      expect(again).toEqual({
        ok: true,
        value: {
          added: false,
          title: "Write Probe",
          authors: ["Probe Author"],
          duplicates: [{ title: "Write Probe", authors: ["Probe Author"] }],
        },
      });
    });

    it("removes the Book the probe added, Calibre answering with nothing to read", async () => {
      const { writes } = await makeTarget();
      await writes.addBook("test-library", PROBE_FILE, false);
      expect(await writes.deleteBooks("test-library", [22])).toEqual({ ok: true, value: undefined });
    });

    it("answers a removal of a Book that does not exist as Calibre does: the same success, nothing said", async () => {
      expect(await (await makeTarget()).writes.deleteBooks("test-library", [99])).toEqual({
        ok: true,
        value: undefined,
      });
    });

    // #245 recording: Calibre keeps one tag per name in any case, so a change of case is a rename.
    it("renames a tag on every Book when one Book's set-fields changes only its case", async () => {
      const { writes, reads } = await makeTarget();
      await writes.setFields({ libraryId: "test-library", bookId: 10, changes: { tags: CASE_ONLY_TAGS } });
      expect(await reads.bookSummaries("test-library", [5])).toMatchObject({
        ok: true,
        value: [{ id: 5, tags: ["Поэзия", "classic"] }],
      });
    });

    // #290 recordings. The replay server keeps no state, so the read after a write names other ids
    // than the read before it, which is the Library as it was.
    it("moves the lastModified of the Book set-fields changed, and of no other", async () => {
      const { writes, reads } = await makeTarget();
      const before = await modifiedTimes(reads, BOOK_IDS);
      await writes.setFields({ libraryId: "test-library", bookId: 3, changes: { tags: ["probe"] } });
      expect(moves(before, await modifiedTimes(reads, [3, 4]))).toEqual([
        [3, 1],
        [4, 0],
      ]);
    });

    it("moves the lastModified of every Book an item rename changed, and of no other", async () => {
      const { writes, reads } = await makeTarget();
      const before = await modifiedTimes(reads, BOOK_IDS);
      await writes.changeCategoryItem("test-library", renameTag("Open license", "Open licence"));
      expect(moves(before, await modifiedTimes(reads, [4, 12, 13, 14, 15]))).toEqual([
        [4, 0],
        [12, 1],
        [13, 1],
        [14, 1],
        [15, 1],
      ]);
    });

    it("respells a series on every Book when one Book's set-fields changes only its case", async () => {
      const { writes, reads } = await makeTarget();
      const before = await modifiedTimes(reads, BOOK_IDS);
      await writes.setFields({ libraryId: "test-library", bookId: 10, changes: { series: CASE_ONLY_SERIES } });
      const read = await reads.bookSummaries("test-library", [3]);
      expect(read).toMatchObject({ ok: true, value: [{ id: 3, series: { name: "sherlock holmes", index: 1 } }] });
      expect(moves(before, await modifiedTimes(reads, [3]))).toEqual([[3, 1]]);
    });

    it("drops a 639-2/B code and a placeholder from a languages value, saying nothing", async () => {
      const result = await (
        await makeTarget()
      ).writes.setFields({ libraryId: "test-library", bookId: 5, changes: { languages: MIXED_LANGUAGES } });
      expect(result).toMatchObject({ ok: true, value: { languages: ["eng"] } });
    });

    // #240 recordings: each change of `items` on its own Books, then the Books it did and did not reach.
    it.each(ITEM_CASES)("$title", async ({ change, changed, after }) => {
      const { writes, reads } = await makeTarget();
      expect(await writes.changeCategoryItem("test-library", change)).toEqual({ ok: true, value: changed });
      const books = await reads.bookSummaries("test-library", Object.keys(after).map(Number));
      const held = (books.ok ? books.value : []).map((book) => {
        const items = itemsOf(book, change.field);
        const { has, lacks } = after[book.id] ?? { has: "" };
        return [book.id, items.includes(has), lacks !== undefined && items.includes(lacks)];
      });
      expect(held).toEqual(Object.keys(after).map((id) => [Number(id), true, false]));
    });

    // #360 recordings: the replay reads each case's Books as Calibre left them after the whole story.
    it.each(AUTHOR_CASES)("$title", async ({ given = [], change, changed, read, after }) => {
      const { writes, reads } = await makeTarget();
      // one at a time, in the recorded order
      for (const { id, authors } of given) {
        await writes.setFields({ libraryId: "test-library", bookId: id, changes: { authors } });
      }
      expect(await writes.changeCategoryItem("test-library", change)).toEqual({ ok: true, value: changed });
      const books = await reads.bookSummaries("test-library", read);
      const authors = Object.fromEntries((books.ok ? books.value : []).map((book) => [book.id, book.authors]));
      expect(authors).toMatchObject(after);
    });

    it("is server_error with Calibre's own message for an item no Book has", async () => {
      const { writes } = await makeTarget();
      const change = { action: "remove", field: "tags", item: "No such tag" } as const;
      expect(await writes.changeCategoryItem("test-library", change)).toMatchObject({
        ok: false,
        error: {
          code: "server_error",
          retryable: false,
          status: 200,
          reason: "No item named No such tag found in the field tags",
        },
      });
    });

    // #489 recordings. Calibre stores the 5553-byte probe EPUB as 5583 bytes, so the size is Calibre's
    // own, which the fake does not copy: these cases check the Formats and a size of that order only.
    it("adds a Format the Book lacks, answering with each of its Formats and its stored size", async () => {
      const { writes } = await makeTarget();
      const result = await writes.addFormat({
        libraryId: "test-library",
        bookId: 10,
        format: "EPUB",
        bytes: PROBE_EPUB,
      });
      const sizes = sizesOf(result);
      expect([Object.keys(sizes).toSorted(), "EPUB" in sizes && sizes.EPUB < 10_000]).toEqual([["EPUB", "PDF"], true]);
    });

    // Book 3's EPUB is 378,479 bytes before
    it("replaces a Format the Book already has, its size now the new file's", async () => {
      const { writes } = await makeTarget();
      const result = await writes.addFormat({
        libraryId: "test-library",
        bookId: 3,
        format: "epub",
        bytes: PROBE_EPUB,
      });
      const sizes = sizesOf(result);
      expect([Object.keys(sizes), "EPUB" in sizes && sizes.EPUB < 10_000]).toEqual([["EPUB"], true]);
    });

    it("adds a Data file to a Book without any, answering with the Book's Data files", async () => {
      expect(await CALLS.addDataFile((await makeTarget()).writes)).toEqual({
        ok: true,
        value: [{ name: "errata.txt", size: 39 }],
      });
    });

    // Book 12's errata.txt is 111 bytes before
    it("overwrites a Data file of the same name, saying nothing", async () => {
      const { writes } = await makeTarget();
      const call = { libraryId: "test-library", bookId: 12, name: "errata.txt", bytes: ERRATA_COPY };
      expect(await writes.addDataFile(call)).toEqual({ ok: true, value: [{ name: "errata.txt", size: 39 }] });
    });

    it("adds a Data file into a folder of the data folder, beside the file of the same name", async () => {
      const { writes } = await makeTarget();
      const call = { libraryId: "test-library", bookId: 12, name: RENAMED_ERRATA, bytes: ERRATA_COPY };
      const result = await writes.addDataFile(call);
      const names = result.ok ? result.value.map(({ name }) => name) : result;
      expect([names, result.ok && result.value.at(-1)]).toEqual([
        ["errata.txt", RENAMED_ERRATA],
        { name: RENAMED_ERRATA, size: 39 },
      ]);
    });

    it("sets a cover on a Book without one, which Calibre then finds with cover:true", async () => {
      const { writes, reads } = await makeTarget();
      const cover = { bytes: COVER_PNG, mimeType: "image/png" };
      const set = await writes.setFields({ libraryId: "test-library", bookId: 9, changes: {}, cover });
      const found = await reads.search("test-library", "id:9 and cover:true", { offset: 0, limit: 0 });
      expect([set.ok, found]).toMatchObject([true, { ok: true, value: { total: 1 } }]);
    });

    // #497 recordings: `add` says nothing of a name it replaces, so the search after it tells
    it("stores a Saved search, replacing the one of the same name without a word", async () => {
      const { writes, reads } = await makeTarget();
      const stored = await CALLS.addSavedSearch(writes);
      const replaced = await writes.addSavedSearch("test-library", { name: "Probe", expression: 'tags:"=Romance"' });
      const found = await reads.search("test-library", 'search:"=Probe"', { offset: 0, limit: 20 });
      expect([stored, replaced, found]).toEqual([
        { ok: true, value: undefined },
        { ok: true, value: undefined },
        { ok: true, value: { total: 1, bookIds: [8] } },
      ]);
    });

    it("answers the removal of a Saved search the Library lacks as it does any other", async () => {
      const { writes } = await makeTarget();
      const known = await CALLS.removeSavedSearch(writes);
      const unknown = await writes.removeSavedSearch("test-library", "NoSuchName");
      expect([known, unknown]).toEqual([
        { ok: true, value: undefined },
        { ok: true, value: undefined },
      ]);
    });

    it.each([
      [
        "a template",
        { name: "Probe template", expression: 'template:"{title}#@#:t:a"' },
        "Templates are not allowed in search expressions",
      ],
      [
        "an expression Calibre cannot parse",
        { name: "Probe broken", expression: "(tags:detective" },
        "Failed to parse search query: ((tags:detective) with error: missing )",
      ],
      [
        "an unknown Saved search in the expression",
        { name: "Probe unknown", expression: 'search:"=NoSuchName"' },
        'Failed to parse search query: (search:"=NoSuchName") with error: Unknown saved search: NoSuchName',
      ],
    ])("is server_error with Calibre's own message for %s", async (_, definition, reason) => {
      const { writes } = await makeTarget();
      expect(await writes.addSavedSearch("test-library", definition)).toMatchObject({
        ok: false,
        error: { code: "server_error", retryable: false, status: 200, reason },
      });
    });

    it("adds a Virtual library, and takes its name again only when told to replace it", async () => {
      const { writes } = await makeTarget();
      const added = await addProbe(writes, "tags:Fantasy", false);
      const refused = await addProbe(writes, "tags:History", false);
      const replaced = await CALLS.addVirtualLibrary(writes);
      expect([added, refused, replaced]).toMatchObject([
        { ok: true },
        refusedWith("A Virtual library named Probe already exists"),
        { ok: true },
      ]);
    });

    it("renames a Virtual library, and refuses a taken or unknown name", async () => {
      const { writes } = await makeTarget();
      await addProbe(writes, "tags:Fantasy", false);
      const renamed = await CALLS.renameVirtualLibrary(writes);
      const taken = await writes.renameVirtualLibrary("test-library", "Probe renamed", "Leisure reading");
      const unknown = await writes.renameVirtualLibrary("test-library", "NoSuchName", "Other");
      expect([renamed, taken, unknown]).toMatchObject([
        { ok: true },
        refusedWith("A Virtual library named Leisure reading already exists"),
        refusedWith("No Virtual library named: NoSuchName"),
      ]);
    });

    it("removes a Virtual library, and refuses an unknown name", async () => {
      const { writes } = await makeTarget();
      await addProbe(writes, "tags:Fantasy", false);
      await CALLS.renameVirtualLibrary(writes);
      const removed = await CALLS.removeVirtualLibrary(writes);
      const unknown = await writes.removeVirtualLibrary("test-library", "NoSuchName");
      expect([removed, unknown]).toMatchObject([{ ok: true }, refusedWith("No Virtual libraries named: NoSuchName")]);
    });

    it.each([
      {
        what: "a template",
        definition: { name: "Probe template", expression: 'template:"{title}#@#:t:a"' },
        reason: "Templates are not allowed in search expressions",
      },
      {
        what: "an expression Calibre cannot parse",
        definition: { name: "Probe broken", expression: "(tags:detective" },
        reason: "Failed to parse search query: ((tags:detective) with error: missing )",
      },
      {
        what: "an unknown Saved search in the expression",
        definition: { name: "Probe unknown", expression: 'search:"=NoSuchName"' },
        reason: 'Failed to parse search query: (search:"=NoSuchName") with error: Unknown saved search: NoSuchName',
      },
    ])("refuses a Virtual library with $what in Calibre's words", async ({ definition, reason }) => {
      const { writes } = await makeTarget();
      const answer = await writes.addVirtualLibrary("test-library", { ...definition, replace: false });
      expect(answer).toMatchObject(refusedWith(reason));
    });

    describe.each(WRITE_METHODS)("%s failures", (method) => {
      it("is write_access_denied with Calibre's reason when Calibre refuses the write", async () => {
        const target = await makeTarget();
        target.refuseNext(method);
        expect(await CALLS[method](target.writes)).toMatchObject({
          ok: false,
          error: { code: "write_access_denied", retryable: false, reason: REFUSAL_REASON },
        });
      });

      it("is write_unconfirmed, sent once, when the connection drops after the request", async () => {
        const target = await makeTarget();
        target.dropNext(method);
        const result = await CALLS[method](target.writes);
        expect([result, target.sent(method)]).toMatchObject([
          { ok: false, error: { code: "write_unconfirmed", retryable: false } },
          1,
        ]);
      });
    });
  });
}
