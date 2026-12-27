// Use-case seam (#495, ADR-0043): what a Book merge keeps beyond the built-in Fields, over FakeContentServer. The
// custom column values, which Calibre's own merge leaves behind, in the same write as the Fields; and the Data
// files, each on the Target Book before the trash, renamed on a name clash and never added twice by a re-run.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { mergeBooks, type MergeBooksPorts, type MergeBooksRequest } from "../../src/app/merge-books.js";
import type { SetFieldsCall } from "../../src/app/ports/content-server.js";
import type { Book, CustomField } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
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
