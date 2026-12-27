// Use-case seam (#495, ADR-0043): what a Book merge keeps beyond the built-in Fields, over FakeContentServer. The
// custom column values, which Calibre's own merge leaves behind, in the same write as the Fields; and the Data
// files, each on the Target Book before the trash, renamed on a name clash and never added twice by a re-run.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { mergeBooks, type MergeBooksPorts, type MergeBooksRequest } from "../../src/app/merge-books.js";
import type { SetFieldsCall } from "../../src/app/ports/content-server.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, ok } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { aCalibreVersion } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { dataFileKey } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";
import { testLibraryColumns } from "../fakes/test-library-columns.js";

const url = "http://localhost:8080";
const LIBRARY = "test-library";
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };
const refused: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };

type ShelfOptions = NonNullable<ConstructorParameters<typeof FakeContentServer>[0]>;

/** test-library with three copies of Emma that differ only in what a test gives: 327, 1429 and 1500. */
function shelf(books: Record<number, Partial<Book>> = {}, options: ShelfOptions = {}): FakeContentServer {
  const emma = { title: "Emma", authors: ["Jane Austen"], formats: ["PDF"] };
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIBRARY, name: LIBRARY })], defaultLibraryId: LIBRARY },
    books: { [LIBRARY]: [327, 1429, 1500].map((id) => aBook({ id, ...emma, ...books[id] })) },
    ...options,
  });
}

const ONE: MergeBooksRequest = { targetId: 327, sourceIds: [1429] };

const run = (server: FakeContentServer, request = ONE, over: Partial<MergeBooksPorts> = {}) =>
  mergeBooks(
    {
      server,
      writes: server,
      libraries: createLibraryResolver({ server }),
      signer: new FakeSigner(),
      clock: { now: () => Date.parse("2026-11-30T12:00:00Z") },
      settings: { serverUrl: url },
      ...over,
    },
    request,
  );

async function previewOf(server: FakeContentServer, request = ONE) {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value;
}

/** The merge `request` asks for, run on the Confirmation of its own Preview, through `over` in place of the server's ports. */
async function confirmed(server: FakeContentServer, request = ONE, over: Partial<MergeBooksPorts> = {}) {
  const { confirmation } = await previewOf(server, request);
  return run(server, { ...request, confirmation: { token: confirmation, accepted: true } }, over);
}

/** The ids of the three Books the Library still has. */
async function left(server: FakeContentServer): Promise<number[]> {
  const found = await server.bookSummaries(LIBRARY, [327, 1429, 1500]);
  return found.ok ? found.value.map((book) => book.id) : [];
}

/** The Target Book's custom columns as stored, without #label, which Calibre builds from others. */
async function columnsNow(server: FakeContentServer): Promise<CustomField[]> {
  const found = await server.book(LIBRARY, 327);
  return found.ok ? writable(found.value?.customFields ?? []) : [];
}

const writable = (columns: readonly CustomField[]) => columns.filter(({ key }) => key !== "#label");

/** The Test library's columns as its Book `id` holds them: Books 3 and 8 have most of them, Book 21 none. */
const columnsOf = (id: number): Partial<Book> => ({ customFields: testLibraryColumns(id, "Emma") });

const genre = (...value: string[]): CustomField => ({
  key: "#genre",
  name: "Genre",
  datatype: "text",
  separator: ",",
  value,
});

/** Number `index` on the reading list Classics, and nothing else in a custom column. */
const onList = (index: number): Partial<Book> => ({
  customFields: [{ key: "#reading_list", name: "Reading list", datatype: "series", value: "Classics", index }],
});

/** The write port of `server` with another set-fields. */
const setFieldsAs = (server: FakeContentServer, setFields: MergeBooksPorts["writes"]["setFields"]) => ({
  writes: {
    addFormat: server.addFormat.bind(server),
    addDataFile: server.addDataFile.bind(server),
    deleteBooks: server.deleteBooks.bind(server),
    setFields,
  },
});

describe("mergeBooks: custom columns", () => {
  it("gives the Target Book every custom value it lacks, in the one write of the Fields", async () => {
    const server = shelf({ 327: { ...columnsOf(21), publisher: "" }, 1429: { ...columnsOf(3), publisher: "Penguin" } });
    expect(await confirmed(server)).toMatchObject({ ok: true, value: { outcome: "merged" } });
    expect(await columnsNow(server)).toEqual(writable(testLibraryColumns(3, "Emma")));
    expect(server.writes.map(({ changes }) => Object.keys(changes))).toEqual([
      expect.arrayContaining(["publisher", "#owned", "#reading_list"]),
    ]);
    expect(await left(server)).toEqual([327, 1500]);
  });

  // The port writes a custom rating in stars only for the columns the call names (#398)
  it("names the custom rating columns to the write port", async () => {
    const server = shelf({ 327: columnsOf(21), 1429: columnsOf(3) });
    const calls: SetFieldsCall[] = [];
    const over = setFieldsAs(server, (call) => {
      calls.push(call);
      return server.setFields(call);
    });
    await confirmed(server, ONE, over);
    expect(calls.map(({ ratingColumns }) => ratingColumns)).toEqual([["#my_rating"]]);
  });

  it("lists each change in the Preview: a date as its day, a series with its number, a long text by length", async () => {
    const { fields } = await previewOf(shelf({ 327: columnsOf(21), 1429: columnsOf(3) }));
    expect(fields.map(({ field, before, after }) => [field, before, after])).toEqual([
      ["#my_rating", null, 4.5],
      ["#owned", null, true],
      ["#price", null, 9.99],
      ["#progress", null, 307],
      ["#read", null, "2026-01-15"],
      ["#reading_list", null, "Classics [1]"],
      ["#review", null, "19 chars"],
      ["#shelf", null, "Detective shelf"],
      ["#status", null, "done"],
    ]);
  });

  it("keeps the Target Book's own values, joins a long text and adds to a column of several values", async () => {
    const own = [...testLibraryColumns(8, "Emma"), genre("Novel")];
    const given = [...testLibraryColumns(3, "Emma"), genre("novel", "Classic")];
    const server = shelf({ 327: { customFields: own }, 1429: { customFields: given } });
    await confirmed(server);
    expect(server.writes.map(({ changes }) => changes)).toEqual([
      {
        "#review": "Re-read the Netherfield ball.\n\nHolmes at his best.",
        "#shelf": "Detective shelf",
        "#genre": ["Novel", "Classic"],
      },
    ]);
  });

  it("confirms an unanswered write by one read, the custom values among what it checks", async () => {
    const server = shelf({ 327: columnsOf(21), 1429: columnsOf(3) });
    server.failNext("setFields", dropped, { afterApplying: true });
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "merged", steps: [{ step: "fields", confirmedByReRead: true }, { step: "trash" }] },
    });
  });

  it("does not confirm an unanswered write whose series number is not stored", async () => {
    const server = shelf({ 327: columnsOf(21), 1429: columnsOf(8) });
    const over = setFieldsAs(server, async (call) => {
      await server.setFields({ ...call, changes: { ...call.changes, "#reading_list": "Classics [1]" } });
      return { ok: false, error: dropped };
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", unconfirmed: { step: { step: "fields" } }, notRun: [{ step: "trash" }] },
    });
  });

  // Calibre answers 200 and stores nothing for a Fixed set value its column no longer allows (#495 probe)
  it("keeps the Source Book out of the trash when Calibre leaves out a Fixed set value", async () => {
    const server = shelf({ 327: columnsOf(21), 1429: columnsOf(3) });
    const over = setFieldsAs(server, ({ changes, ...call }) => {
      const { "#status": _left, ...stored } = changes;
      return server.setFields({ ...call, changes: stored });
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [], unconfirmed: { step: { step: "fields" } }, notRun: [{ step: "trash" }] },
    });
    expect([server.deletions, await left(server)]).toEqual([[], [327, 1429, 1500]]);
  });

  it("shows on a re-run what is already there, and adds no long text twice", async () => {
    const server = shelf({
      327: { customFields: [...testLibraryColumns(12, "Emma"), genre("Novel")] },
      1429: { customFields: [...testLibraryColumns(3, "Emma"), genre("Classic")] },
    });
    server.failNext("deleteBooks", refused);
    await confirmed(server);
    const preview = await previewOf(server);
    expect(preview.fields).toEqual([]);
    // the values of Book 12's columns differ, but for the ones added to or filled, and #owned, true on both
    expect(preview.alreadyThere).toEqual(["#owned", "#review", "#shelf", "#genre", "cover"]);
  });

  it("does not name a series as already there when its number differs", async () => {
    expect((await previewOf(shelf({ 327: onList(1), 1429: onList(2) }))).alreadyThere).toEqual(["cover"]);
    expect((await previewOf(shelf({ 327: onList(2), 1429: onList(2) }))).alreadyThere).toEqual([
      "#reading_list",
      "cover",
    ]);
  });
});

const slow: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
const BOTH: MergeBooksRequest = { targetId: 327, sourceIds: [1429, 1500] };

/** The content of a Book's Data files, by name. */
type Files = Record<string, string>;

const bytes = (text: string) => new TextEncoder().encode(text);

/** {@link shelf} whose Books, alike in all else, hold these Data files, on this Calibre. */
function filesShelf(files: Record<number, Files>, version = "9.21.0"): FakeContentServer {
  const held = Object.entries(files).map(([id, named]) => ({ id: Number(id), named: Object.entries(named) }));
  const libraries = [aLibrary({ id: LIBRARY, name: LIBRARY })];
  return shelf(
    {},
    {
      info: { libraries, defaultLibraryId: LIBRARY, calibreVersion: aCalibreVersion(version) },
      dataFiles: {
        [LIBRARY]: Object.fromEntries(
          held.map(({ id, named }) => [id, named.map(([name, text]) => ({ name, size: bytes(text).length }))]),
        ),
      },
      dataFileBytes: Object.fromEntries(
        held.flatMap(({ id, named }) => named.map(([name, text]) => [dataFileKey(LIBRARY, id, name), bytes(text)])),
      ),
    },
  );
}

/** The Target Book's Data files with their content. */
async function filesNow(server: FakeContentServer): Promise<Files> {
  const listed = await server.dataFiles(LIBRARY, 327);
  const names = listed.ok ? listed.value.map(({ name }) => name) : [];
  const entries = names.map(async (name) => {
    const read = await server.dataFile(LIBRARY, 327, name);
    return [name, read.ok ? new TextDecoder().decode(read.value) : "unreadable"] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

const uploaded = (server: FakeContentServer) => server.dataFileUploads.map(({ name }) => name);

/** The write port of `server`, with the methods of `over` in place of its own. */
const writesOf = (server: FakeContentServer, over: Partial<MergeBooksPorts["writes"]>) => ({
  writes: {
    addDataFile: server.addDataFile.bind(server),
    addFormat: server.addFormat.bind(server),
    deleteBooks: server.deleteBooks.bind(server),
    setFields: server.setFields.bind(server),
    ...over,
  },
});

/** The read port of `server`, with the methods of `over` in place of its own. */
const readsOf = (server: FakeContentServer, over: Partial<MergeBooksPorts["server"]>) => ({
  server: {
    annotations: server.annotations.bind(server),
    bookSummaries: server.bookSummaries.bind(server),
    cover: server.cover.bind(server),
    dataFile: server.dataFile.bind(server),
    dataFiles: server.dataFiles.bind(server),
    formatFile: server.formatFile.bind(server),
    libraryInfo: server.libraryInfo.bind(server),
    search: server.search.bind(server),
    ...over,
  },
});

describe("mergeBooks: Data files", () => {
  it("puts each Source Book's Data files on the Target Book after the Fields and before the trash", async () => {
    const server = filesShelf({ 1429: { "errata.txt": "one" }, 1500: { "code/a.py": "two" } });
    await server.setFields({ libraryId: LIBRARY, bookId: 1429, changes: { publisher: "Penguin" } });
    expect(await confirmed(server, BOTH)).toMatchObject({
      ok: true,
      value: {
        outcome: "merged",
        steps: [
          { step: "fields" },
          { step: "data_file", name: "errata.txt", sourceId: 1429, as: "errata.txt", size: 3 },
          { step: "data_file", name: "code/a.py", sourceId: 1500, as: "code/a.py", size: 3 },
          { step: "trash", bookIds: [1429, 1500] },
        ],
      },
    });
    expect(await filesNow(server)).toEqual({ "errata.txt": "one", "code/a.py": "two" });
    expect(await left(server)).toEqual([327]);
  });

  // /data-files/upload overwrites a name the Book has; Calibre's own merge puts the second file into these folders (#489)
  it("renames a file whose name is taken, and keeps the Target Book's own", async () => {
    const server = filesShelf({
      327: { "errata.txt": "mine", "code/a.py": "mine" },
      1429: { "errata.txt": "one", "code/a.py": "one" },
      1500: { "errata.txt": "two" },
    });
    const { dataFiles } = await previewOf(server, BOTH);
    expect(dataFiles).toEqual([
      { name: "errata.txt", sourceId: 1429, size: 3, action: "moves", as: "merge conflict/errata.txt" },
      { name: "code/a.py", sourceId: 1429, size: 3, action: "moves", as: "merge conflict/code/a.py" },
      { name: "errata.txt", sourceId: 1500, size: 3, action: "moves", as: "merge conflict 1/errata.txt" },
    ]);
    expect(uploaded(server)).toEqual([]);
    await confirmed(server, BOTH);
    expect(await filesNow(server)).toEqual({
      "errata.txt": "mine",
      "code/a.py": "mine",
      "merge conflict/errata.txt": "one",
      "merge conflict/code/a.py": "one",
      "merge conflict 1/errata.txt": "two",
    });
  });

  // On macOS and Windows these are one file: uploading Errata.txt overwrote errata.txt (#495 probe)
  it.each([
    ["only in case", "Errata.txt"],
    ["only in how an accent is stored", "re\u0301sume\u0301.txt"],
  ])("renames a file whose name differs from a taken one %s", async (_, name) => {
    const server = filesShelf({
      327: { "errata.txt": "mine", "r\u00e9sum\u00e9.txt": "mine" },
      1429: { [name]: "one" },
    });
    expect((await previewOf(server)).dataFiles).toMatchObject([{ action: "moves", as: `merge conflict/${name}` }]);
  });

  it("does not add a file the Target Book holds byte for byte, and renames one that only has its size", async () => {
    const server = filesShelf({
      327: { "errata.txt": "one" },
      1429: { "errata.txt": "one" },
      1500: { "errata.txt": "two" },
    });
    expect((await previewOf(server, BOTH)).dataFiles).toEqual([
      { name: "errata.txt", sourceId: 1429, size: 3, action: "already_there", as: "errata.txt" },
      { name: "errata.txt", sourceId: 1500, size: 3, action: "moves", as: "merge conflict/errata.txt" },
    ]);
    await confirmed(server, BOTH);
    expect(uploaded(server)).toEqual(["merge conflict/errata.txt"]);
  });

  it("adds a file two Source Books share once", async () => {
    const server = filesShelf({ 1429: { "errata.txt": "one" }, 1500: { "errata.txt": "one" } });
    await confirmed(server, BOTH);
    expect(await filesNow(server)).toEqual({ "errata.txt": "one" });
  });

  it("adds an empty file", async () => {
    const server = filesShelf({ 1429: { "empty.txt": "" } });
    expect(await confirmed(server)).toMatchObject({ ok: true, value: { outcome: "merged" } });
    expect(await filesNow(server)).toEqual({ "empty.txt": "" });
  });
});

describe("mergeBooks: Data files on an older Calibre", () => {
  const tooOld = err({ code: "calibre_too_old", retryable: false, url, needed: "9.18", libraryId: LIBRARY });

  it("is refused before any write when a Source Book has a Data file and Calibre is older than 9.18", async () => {
    const server = filesShelf({ 1500: { "errata.txt": "one" } }, "9.17.0");
    expect(await run(server, BOTH)).toEqual(tooOld);
    expect([server.writes, uploaded(server), server.deletions]).toEqual([[], [], []]);
  });

  it("goes on without one, also when the Target Book has some", async () => {
    const server = filesShelf({ 327: { "errata.txt": "mine" } }, "9.17.0");
    const preview = await previewOf(server);
    expect([preview.dataFiles, preview.dataFilesUnread]).toEqual([[], undefined]);
    expect(await confirmed(server)).toMatchObject({ ok: true, value: { outcome: "merged" } });
  });

  // `data_files` came to the Book's metadata in 7.23, so an older Calibre looks like one whose Books have none
  it("says that they are not read when Calibre is older than 7.23", async () => {
    const preview = await previewOf(filesShelf({}, "7.22.0"));
    expect([preview.dataFiles, preview.dataFilesUnread]).toEqual([[], true]);
    expect((await previewOf(filesShelf({}, "7.23.0"))).dataFilesUnread).toBeUndefined();
  });
});

describe("mergeBooks: a Data file step without a good answer", () => {
  const TWO = { 1429: { "a.txt": "one", "b.txt": "two" } };
  const A = { step: "data_file", name: "a.txt", sourceId: 1429 };
  const B = { step: "data_file", name: "b.txt", sourceId: 1429 };
  const TRASH = { step: "trash", bookIds: [1429] };

  it("counts it as done when one read of the Target Book's Data files shows it", async () => {
    const server = filesShelf(TWO);
    server.failNext("addDataFile", dropped, { afterApplying: true });
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "merged", steps: [{ ...A, confirmedByReRead: true }, B, TRASH] },
    });
    expect(uploaded(server)).toEqual(["a.txt", "b.txt"]);
  });

  it("leaves it unconfirmed when the read does not show it, and runs no step after it", async () => {
    const server = filesShelf(TWO);
    server.failNext("addDataFile", dropped);
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [], unconfirmed: { step: A, error: dropped, gone: [] }, notRun: [B, TRASH] },
    });
    expect([server.deletions, await left(server)]).toEqual([[], [327, 1429, 1500]]);
  });

  it("leaves it unconfirmed when the read shows a file of another size", async () => {
    const server = filesShelf({ 1429: { "a.txt": "one" } });
    const over = writesOf(server, {
      addDataFile: async (call) => {
        await server.addDataFile({ ...call, bytes: call.bytes.slice(1) });
        return err(dropped);
      },
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({ ok: true, value: { unconfirmed: { step: A } } });
  });

  it("leaves it unconfirmed when the read fails", async () => {
    const server = filesShelf(TWO);
    const over = writesOf(server, {
      addDataFile: () => {
        server.failDataFilesWith(slow);
        return Promise.resolve(err(dropped));
      },
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({ ok: true, value: { unconfirmed: { step: A } } });
  });

  // Calibre answers 200 with no error for a name it does not store (#489 probe of ../escape.txt)
  it("keeps the Source Book out of the trash when Calibre's answer does not list the file", async () => {
    const server = filesShelf(TWO);
    const over = writesOf(server, { addDataFile: () => Promise.resolve(ok([])) });
    expect(await confirmed(server, ONE, over)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", unconfirmed: { step: A }, notRun: [B, TRASH] },
    });
    expect(server.deletions).toEqual([]);
  });

  it("stops at a refused one, and a re-run adds only the rest", async () => {
    const server = filesShelf({ 327: { "a.txt": "mine" }, ...TWO });
    let sent = 0;
    const over = writesOf(server, {
      addDataFile: (call) => {
        sent += 1;
        return sent === 2 ? Promise.resolve(err(refused)) : server.addDataFile(call);
      },
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [A], failed: { step: B, error: refused }, notRun: [TRASH] },
    });
    expect((await previewOf(server)).dataFiles).toMatchObject([
      { name: "a.txt", action: "already_there", as: "merge conflict/a.txt" },
      { name: "b.txt", action: "moves", as: "b.txt" },
    ]);
    expect(await confirmed(server)).toMatchObject({ ok: true, value: { outcome: "merged", steps: [B, TRASH] } });
    expect(await filesNow(server)).toEqual({ "a.txt": "mine", "merge conflict/a.txt": "one", "b.txt": "two" });
  });

  it("fails with nothing written when the first file cannot be read", async () => {
    const server = filesShelf(TWO);
    const over = readsOf(server, { dataFile: () => Promise.resolve(err(slow)) });
    expect(await confirmed(server, ONE, over)).toEqual(err({ ...slow, libraryId: LIBRARY }));
    expect([uploaded(server), server.deletions]).toEqual([[], []]);
  });
});

describe("mergeBooks: a Preview that cannot read the Data files", () => {
  const failure = err({ ...slow, libraryId: LIBRARY });

  it.each([
    ["the Source Book's", 1429],
    ["the Target Book's", 327],
  ])("fails when %s list cannot be read", async (_, unread) => {
    const server = filesShelf({ 1429: { "errata.txt": "one" } });
    const over = readsOf(server, {
      dataFiles: (libraryId, id) => (id === unread ? Promise.resolve(err(slow)) : server.dataFiles(libraryId, id)),
    });
    expect(await run(server, ONE, over)).toEqual(failure);
  });

  it.each([
    ["the Target Book's", 327],
    ["the Source Book's", 1429],
  ])("fails when %s file cannot be read to compare them", async (_, unread) => {
    const server = filesShelf({ 327: { "errata.txt": "one" }, 1429: { "errata.txt": "one" } });
    const over = readsOf(server, {
      dataFile: (libraryId, id, name) =>
        id === unread ? Promise.resolve(err(slow)) : server.dataFile(libraryId, id, name),
    });
    expect(await run(server, ONE, over)).toEqual(failure);
  });

  it("fails when Calibre's version cannot be read", async () => {
    const server = filesShelf({});
    const libraries = createLibraryResolver({ server });
    const over = { libraries, ...readsOf(server, { libraryInfo: () => Promise.resolve(err(slow)) }) };
    expect(await run(server, ONE, over)).toEqual(failure);
  });
});

const refusedFor = (id: number) =>
  err({ code: "confirmation_invalid", reason: "books_changed", changed: [id], gone: [], libraryId: LIBRARY });

// Adding a Data file does not move the Book's last_modified (#489), so the Confirmation binds the files too
describe("mergeBooks: the Confirmation and the Data files the Preview showed", () => {
  const confirmAfter = async (server: FakeContentServer, change: Files, bookId: number) => {
    const { confirmation } = await previewOf(server);
    for (const [name, text] of Object.entries(change)) {
      await server.addDataFile({ libraryId: LIBRARY, bookId, name, bytes: bytes(text) });
    }
    return run(server, { ...ONE, confirmation: { token: confirmation, accepted: true } });
  };
  it.each<[string, Record<number, Files>, number]>([
    ["the Source Book got its first one", {}, 1429],
    ["the Source Book got another one", { 1429: { "errata.txt": "one" } }, 1429],
    ["the Target Book got one while the Source Book has some", { 1429: { "errata.txt": "one" } }, 327],
  ])("is refused, with nothing written, when %s", async (_, files, changed) => {
    const server = filesShelf(files);
    expect(await confirmAfter(server, { "notes.txt": "new" }, changed)).toEqual(refusedFor(changed));
    expect(server.deletions).toEqual([]);
  });

  it("is refused when a file was replaced by one of another size", async () => {
    const server = filesShelf({ 1429: { "errata.txt": "one" } });
    expect(await confirmAfter(server, { "errata.txt": "longer" }, 1429)).toEqual(refusedFor(1429));
  });

  it("is refused, and names the Book as gone, when the Target Book is in the trash", async () => {
    const server = filesShelf({ 1429: { "errata.txt": "one" } });
    const { confirmation } = await previewOf(server);
    await server.deleteBooks(LIBRARY, [327]);
    expect(await run(server, { ...ONE, confirmation: { token: confirmation, accepted: true } })).toMatchObject({
      ok: false,
      error: { code: "confirmation_invalid", reason: "books_changed", changed: [], gone: [327] },
    });
  });

  it("holds when only the Target Book has Data files and got another", async () => {
    const server = filesShelf({ 327: { "errata.txt": "mine" } });
    expect(await confirmAfter(server, { "notes.txt": "new" }, 327)).toMatchObject({ ok: true });
  });
});

// Lower case writes a last sigma in another way than one inside a word, but the file system does not
it("renames a Data file whose Greek name differs from a taken one only in case", async () => {
  const server = filesShelf({ 327: { "οδοσ 1.txt": "mine" }, 1429: { "ΟΔΟΣ 1.txt": "one" } });
  expect((await previewOf(server)).dataFiles).toMatchObject([{ action: "moves", as: "merge conflict/ΟΔΟΣ 1.txt" }]);
});

it("renames a Data file whose German name differs from a taken one only in case", async () => {
  const server = filesShelf({ 327: { "GRO\u1E9E.txt": "mine" }, 1429: { "gro\u00DF.txt": "one" } });
  expect((await previewOf(server)).dataFiles).toMatchObject([{ action: "moves", as: "merge conflict/gro\u00DF.txt" }]);
});

describe("mergeBooks: what set-fields and the upload answer", () => {
  // set-fields answers a long text as rendered HTML, and with every column of the Book, changed or not
  it("takes a step as done, with no read after it, when only other columns of the answer differ", async () => {
    const server = shelf({ 327: columnsOf(8), 1429: columnsOf(3) });
    const over = setFieldsAs(server, async (call) => {
      const stored = await server.setFields(call);
      server.failSummariesWith(slow);
      return stored.ok ? ok({ ...stored.value, "#review": "<p>rendered</p>" }) : stored;
    });
    expect(await confirmed(server, ONE, over)).toMatchObject({ ok: true, value: { outcome: "merged" } });
  });

  it("does not take another file of the same size for the one it added", async () => {
    const server = filesShelf({ 1429: { "a.txt": "one" } });
    const over = writesOf(server, { addDataFile: () => Promise.resolve(ok([{ name: "b.txt", size: 3 }])) });
    expect(await confirmed(server, ONE, over)).toMatchObject({ ok: true, value: { outcome: "stopped" } });
  });
});

describe("mergeBooks: Data files compared", () => {
  it("renames a file that shares only some bytes with the one that has its name", async () => {
    const server = filesShelf({ 327: { "errata.txt": "one" }, 1429: { "errata.txt": "ore" } });
    expect((await previewOf(server)).dataFiles).toMatchObject([{ action: "moves", as: "merge conflict/errata.txt" }]);
  });

  it("reads no file to compare two of different sizes", async () => {
    const server = filesShelf({ 327: { "errata.txt": "mine" }, 1429: { "errata.txt": "one" } });
    const over = readsOf(server, { dataFile: () => Promise.resolve(err(slow)) });
    expect(await run(server, ONE, over)).toMatchObject({ ok: true, value: { outcome: "preview" } });
  });
});

/** The call with its Preview's Confirmation accepted. */
const acceptedOf = async (server: FakeContentServer): Promise<MergeBooksRequest> => ({
  ...ONE,
  confirmation: { token: (await previewOf(server)).confirmation, accepted: true },
});

describe("mergeBooks: the Data files read again for a Confirmation", () => {
  const TWO = { 1429: { "a.txt": "one", "b.txt": "two", "c.txt": "six" } };

  it("holds when Calibre lists the same files in another order", async () => {
    const server = filesShelf(TWO);
    const request = await acceptedOf(server);
    const over = readsOf(server, {
      dataFiles: async (libraryId, id) => {
        const listed = await server.dataFiles(libraryId, id);
        return listed.ok ? ok(listed.value.toReversed()) : listed;
      },
    });
    expect(await run(server, request, over)).toMatchObject({ ok: true, value: { outcome: "merged" } });
  });

  it("writes nothing when they cannot be read", async () => {
    const server = filesShelf(TWO);
    const request = await acceptedOf(server);
    server.failDataFilesWith(slow);
    expect(await run(server, request)).toEqual(err({ ...slow, libraryId: LIBRARY }));
    expect([uploaded(server), server.deletions]).toEqual([[], []]);
  });
});
