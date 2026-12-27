// Use-case seam (#494, ADR-0027, ADR-0043): a Book merge that stops part way, over FakeContentServer. Each step
// refused, cut off before or after Calibre applied it, or half applied: what the result lists, the one read that
// follows an unanswered step, the Source Books kept out of the trash, and the re-run that finishes only the rest.
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { mergeBooks, type MergeBooksPorts, type MergeBooksRequest } from "../../src/app/merge-books.js";
import type { Book } from "../../src/domain/book/book.js";
import { withoutCoverQuery } from "../../src/domain/book/book-files.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, type Result } from "../../src/domain/kernel/result.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { coverKey, FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const url = "http://localhost:8080";
const LIBRARY = "test-library";
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };
const refused: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };
const slow: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };

/** What Book 1429 has and the Target Book lacks, besides its cover. */
const RICH: Partial<Book> = {
  formats: ["EPUB"],
  tags: ["novel", "Classic"],
  publisher: "Penguin",
  published: "2003-01-14T22:00:00+00:00",
  series: { name: "Austen", index: 4 },
  rating: 4.5,
  identifiers: { isbn: "9780141439587" },
  comments: "<p>theirs</p>",
};

/** test-library with three copies of Emma: 327 (a PDF, no cover), 1429 (`source`, with a cover) and 1500 (a MOBI). */
function shelf(source: Partial<Book> = RICH): FakeContentServer {
  const emma = { title: "Emma", authors: ["Jane Austen"], lastModified: "2026-11-26T07:50:17+00:00" };
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIBRARY, name: LIBRARY })], defaultLibraryId: LIBRARY },
    books: {
      [LIBRARY]: [
        aBook({ id: 327, ...emma, formats: ["PDF"], tags: ["Novel"], comments: "<p>mine</p>" }),
        aBook({ id: 1429, ...emma, ...source }),
        aBook({ id: 1500, ...emma, formats: ["MOBI"] }),
      ],
    },
    covers: { [coverKey(LIBRARY, 1429)]: { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/jpeg" } },
    matches: { [LIBRARY]: { [withoutCoverQuery(327)]: [327] } },
  });
}

type Writes = MergeBooksPorts["writes"];

/** The write port of `server`, with the methods of `over` in place of its own. */
const writesOf = (server: FakeContentServer, over: Partial<Writes>): Writes => ({
  addDataFile: (call) => server.addDataFile(call),
  addFormat: (call) => server.addFormat(call),
  setFields: (call) => server.setFields(call),
  deleteBooks: (libraryId, ids) => server.deleteBooks(libraryId, ids),
  ...over,
});

/** The write port of `server` whose removal moves only the first Book to the trash before the connection drops. */
const trashOnlyFirst = (server: FakeContentServer): Writes =>
  writesOf(server, {
    deleteBooks: async (libraryId, ids) => {
      await server.deleteBooks(libraryId, ids.slice(0, 1));
      return err(dropped);
    },
  });

const BOTH: MergeBooksRequest = { targetId: 327, sourceIds: [1429, 1500] };

const run = (server: FakeContentServer, request = BOTH, over: Partial<MergeBooksPorts> = {}) =>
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

async function previewOf(server: FakeContentServer, request = BOTH) {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value;
}

/** The merge `request` asks for, run on the Confirmation of its own Preview, through `over` in place of the server's ports. */
async function confirmed(server: FakeContentServer, request = BOTH, over: Partial<MergeBooksPorts> = {}) {
  const { confirmation } = await previewOf(server, request);
  return run(server, { ...request, confirmation: { token: confirmation, accepted: true } }, over);
}

/** The ids of the three Books the Library still has. */
async function left(server: FakeContentServer): Promise<number[]> {
  const found = await server.bookSummaries(LIBRARY, [327, 1429, 1500]);
  return found.ok ? found.value.map((book) => book.id) : [];
}

/** The Target Book and its cover as stored, without the time of its last change. */
async function targetNow(server: FakeContentServer) {
  const [book, cover] = [await server.book(LIBRARY, 327), await server.cover(LIBRARY, 327)];
  if (!book.ok || !book.value || !cover.ok) throw new Error("no Target Book");
  const { lastModified: _, uuid: __, ...kept } = book.value;
  return { ...kept, cover: cover.value };
}

/** The Target Book after a merge nothing stopped. */
async function targetMerged() {
  const server = shelf();
  await confirmed(server);
  return targetNow(server);
}

const EPUB = { step: "format", format: "EPUB", sourceId: 1429 };
const MOBI = { step: "format", format: "MOBI", sourceId: 1500 };
const FIELDS = { step: "fields", coverFrom: 1429 };
const TRASH = { step: "trash", bookIds: [1429, 1500] };

/** Each step's write, with the steps done before it and the ones after it. */
const STEPS = [
  ["addFormat", EPUB, { done: [], after: [MOBI, FIELDS, TRASH] }],
  ["setFields", FIELDS, { done: [EPUB, MOBI], after: [TRASH] }],
  ["deleteBooks", TRASH, { done: [EPUB, MOBI, FIELDS], after: [] }],
] as const;

describe("mergeBooks: a step with no answer that one read confirms (ADR-0027)", () => {
  it.each(STEPS)("counts %s as done, says a read showed it, and finishes the merge", async (method, step) => {
    const server = shelf();
    server.failNext(method, dropped, { afterApplying: true });
    const result = await confirmed(server);
    expect(result).toMatchObject({ ok: true, value: { outcome: "merged" } });
    const steps = result.ok && result.value.outcome === "merged" ? result.value.steps : [];
    expect(steps.filter((done) => done.confirmedByReRead)).toMatchObject([step]);
    expect(steps).toHaveLength(4);
    expect(await targetNow(server)).toEqual(await targetMerged());
    expect(await left(server)).toEqual([327]);
    // each write was sent once: the read is no retry
    expect([server.formatUploads.length, server.writes.length, server.deletions.length]).toEqual([2, 1, 1]);
  });

  it.each(STEPS)("makes one read after %s", async (method) => {
    const reads = async (failing: boolean): Promise<number> => {
      const server = shelf();
      if (failing) server.failNext(method, dropped, { afterApplying: true });
      let count = 0;
      const counted: MergeBooksPorts["server"] = {
        annotations: (...args) => server.annotations(...args),
        cover: (...args) => server.cover(...args),
        dataFile: (...args) => server.dataFile(...args),
        dataFiles: (...args) => server.dataFiles(...args),
        libraryInfo: () => server.libraryInfo(),
        formatFile: (...args) => server.formatFile(...args),
        bookSummaries: (...args) => {
          count += 1;
          return server.bookSummaries(...args);
        },
        search: (...args) => {
          count += 1;
          return server.search(...args);
        },
      };
      await confirmed(server, BOTH, { server: counted });
      return count;
    };
    expect((await reads(true)) - (await reads(false))).toBe(1);
  });
});

/** {@link shelf} whose Book 1429 brings only its cover: neither a Format nor a Field. */
const coverShelf = () => shelf({ formats: ["PDF"], tags: ["Novel"] });
const ONE: MergeBooksRequest = { targetId: 327, sourceIds: [1429] };

describe("mergeBooks: a step with no answer that writes only the cover", () => {
  it("counts it as done when Calibre now finds a cover", async () => {
    const server = coverShelf();
    server.failNext("setFields", dropped, { afterApplying: true });
    expect(await confirmed(server, ONE)).toMatchObject({
      ok: true,
      value: {
        outcome: "merged",
        steps: [{ step: "fields", changes: {}, coverFrom: 1429, confirmedByReRead: true }, { step: "trash" }],
      },
    });
  });

  it("leaves it unconfirmed, and the Source Book in place, when Calibre finds none", async () => {
    const server = coverShelf();
    server.failNext("setFields", dropped);
    expect(await confirmed(server, ONE)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [], unconfirmed: { step: { step: "fields", coverFrom: 1429 } } },
    });
    expect([server.deletions, await left(server)]).toEqual([[], [327, 1429, 1500]]);
  });

  it("names no Source Book as gone", async () => {
    const server = coverShelf();
    server.failNext("setFields", dropped);
    expect(await confirmed(server, ONE)).toMatchObject({ ok: true, value: { unconfirmed: { gone: [] } } });
  });
});

describe("mergeBooks: a step with no answer that the read does not confirm", () => {
  it.each(STEPS)("reports %s as unconfirmed and runs no step after it", async (method, step, { done, after }) => {
    const server = shelf();
    server.failNext(method, dropped);
    const result = await confirmed(server);
    // not an error, also for the first step: it may have been written
    expect(result).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: done, unconfirmed: { step, error: dropped, gone: [] }, notRun: after },
    });
    expect(result.ok && "failed" in result.value).toBe(false);
    expect(await left(server)).toEqual([327, 1429, 1500]);
    expect(server.deletions).toHaveLength(method === "deleteBooks" ? 1 : 0);
  });

  it.each(STEPS)("reports %s as unconfirmed when the read fails too", async (method, step, { done, after }) => {
    const server = shelf();
    server.failNext(method, dropped, { afterApplying: true });
    const unreadableOnceLost = async <T>(sent: Promise<Result<T, ContentServerError>>) => {
      const answer = await sent;
      if (!answer.ok) server.failSummariesWith(slow);
      return answer;
    };
    const writes: Writes = {
      addDataFile: (call) => unreadableOnceLost(server.addDataFile(call)),
      addFormat: (call) => unreadableOnceLost(server.addFormat(call)),
      setFields: (call) => unreadableOnceLost(server.setFields(call)),
      deleteBooks: (libraryId, ids) => unreadableOnceLost(server.deleteBooks(libraryId, ids)),
    };
    expect(await confirmed(server, BOTH, { writes })).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: done, unconfirmed: { step, error: dropped, gone: [] }, notRun: after },
    });
  });

  it("does not count Fields as written when Calibre set only the first of them", async () => {
    const server = shelf();
    const writes = writesOf(server, {
      setFields: async (call) => {
        await server.setFields({ ...call, changes: { publisher: "Penguin" } });
        return err(dropped);
      },
    });
    expect(await confirmed(server, BOTH, { writes })).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [EPUB, MOBI], unconfirmed: { step: FIELDS }, notRun: [TRASH] },
    });
    expect(server.deletions).toEqual([]);
  });

  it("names the Source Books that are gone when only some went to the trash", async () => {
    const server = shelf();
    expect(await confirmed(server, BOTH, { writes: trashOnlyFirst(server) })).toMatchObject({
      ok: true,
      value: { outcome: "stopped", unconfirmed: { step: TRASH, gone: [1429] }, notRun: [] },
    });
  });
});

// a 2xx is a Committed write, even when this server cannot read what it says
describe("mergeBooks: a step whose answer cannot be read", () => {
  const unreadable: ContentServerError = { code: "bad_response", retryable: false, url, status: 200 };

  it("is done when one read shows it", async () => {
    const server = shelf();
    server.failNext("addFormat", unreadable, { afterApplying: true });
    const result = await confirmed(server);
    expect(result).toMatchObject({ ok: true, value: { outcome: "merged", steps: [EPUB, MOBI, FIELDS, TRASH] } });
    // Calibre did answer, so nothing says that its answer was lost
    expect(JSON.stringify(result)).not.toContain("confirmedByReRead");
    expect(await targetNow(server)).toEqual(await targetMerged());
  });

  it("fails when Calibre answered 200 with its own refusal", async () => {
    const refusal = { code: "server_error", retryable: false, url, status: 200, reason: "no space left" } as const;
    const server = shelf();
    server.failNext("addFormat", refusal);
    expect(await confirmed(server)).toEqual(err({ ...refusal, libraryId: LIBRARY }));
  });

  it("is unconfirmed, not an error, when the read does not show it", async () => {
    const server = shelf();
    server.failNext("addFormat", unreadable);
    expect(await confirmed(server)).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: [], unconfirmed: { step: EPUB, error: unreadable } },
    });
  });

  it("fails when Calibre answered that it did not take the write", async () => {
    const server = shelf();
    server.failNext("addFormat", { ...unreadable, status: 400 });
    expect(await confirmed(server)).toMatchObject({ ok: false, error: { code: "bad_response", status: 400 } });
  });
});

describe("mergeBooks: a step Calibre refuses", () => {
  it.each(STEPS.slice(1))("lists the steps after %s as not run", async (method, step, { done, after }) => {
    const server = shelf();
    server.failNext(method, refused);
    const result = await confirmed(server);
    expect(result).toMatchObject({
      ok: true,
      value: { outcome: "stopped", steps: done, failed: { step, error: refused }, notRun: after },
    });
    expect(await left(server)).toEqual([327, 1429, 1500]);
  });

  it("is an error when it is the first step, since nothing was written", async () => {
    const server = shelf();
    server.failNext("addFormat", refused);
    expect(await confirmed(server)).toEqual(err({ ...refused, libraryId: LIBRARY }));
  });
});

describe("mergeBooks: a re-run after a merge that stopped", () => {
  it("shows what is already on the Target Book, and plans only the trash, when only that is left", async () => {
    const server = shelf();
    server.failNext("deleteBooks", refused);
    await confirmed(server);
    const preview = await previewOf(server);
    expect(preview.formats.map(({ format, action }) => [format, action])).toEqual([
      ["EPUB", "dropped"],
      ["MOBI", "dropped"],
    ]);
    expect([preview.fields, preview.coverFrom]).toEqual([[], null]);
    expect(preview.alreadyThere).toEqual([
      "publisher",
      "rating",
      "pubdate",
      "series",
      "tags",
      "comments",
      "identifiers",
      "cover",
    ]);
  });

  it("names no Field as already there before a first merge, nor one whose value differs", async () => {
    expect((await previewOf(shelf())).alreadyThere).toEqual([]);
    const server = shelf();
    await server.setFields({
      libraryId: LIBRARY,
      bookId: 327,
      changes: { publisher: "Vintage", identifiers: { isbn: "9780307386861" }, series: "Works", series_index: 4 },
    });
    expect((await previewOf(server)).alreadyThere).toEqual([]);
  });

  it("names tags and identifiers as already there beside more of the Target Book's own, one of them another value", async () => {
    const server = shelf({ tags: ["Classic"], identifiers: { isbn: "9780141439587", goodreads: "6969" } });
    await server.setFields({
      libraryId: LIBRARY,
      bookId: 327,
      changes: { tags: ["Classic", "Novel"], identifiers: { isbn: "9780307386861", goodreads: "6969", doi: "10/1" } },
    });
    expect((await previewOf(server)).alreadyThere).toEqual(["tags", "identifiers goodreads"]);
  });

  it("counts the identifiers of every Source Book, and names the types held when one differs", async () => {
    const server = shelf({ identifiers: { isbn: "9780141439587", goodreads: "6969" } });
    await server.setFields({ libraryId: LIBRARY, bookId: 1500, changes: { identifiers: { goodreads: "7" } } });
    await server.setFields({
      libraryId: LIBRARY,
      bookId: 327,
      changes: { identifiers: { isbn: "9780141439587", goodreads: "6969" } },
    });
    expect((await previewOf(server)).alreadyThere).toEqual(["identifiers isbn, goodreads"]);
    expect((await previewOf(server, ONE)).alreadyThere).toEqual(["identifiers"]);
  });

  it("names identifiers the merge still adds to only among the Fields that change", async () => {
    const server = shelf({ identifiers: { isbn: "9780141439587", goodreads: "6969" } });
    await server.setFields({ libraryId: LIBRARY, bookId: 327, changes: { identifiers: { goodreads: "6969" } } });
    const preview = await previewOf(server);
    expect(preview.fields.map(({ field }) => field)).toEqual(["identifiers"]);
    expect(preview.alreadyThere).toEqual([]);
  });

  it("does not name a series as already there when its index differs", async () => {
    const server = shelf({ series: { name: "Austen", index: 4 } });
    await server.setFields({ libraryId: LIBRARY, bookId: 327, changes: { series: "Austen", series_index: 1 } });
    expect((await previewOf(server)).alreadyThere).toEqual([]);
  });

  it("names the published date Calibre stored a day later as already there", async () => {
    const server = shelf({ published: "2020-05-01T12:00:00+00:00" });
    await server.setFields({ libraryId: LIBRARY, bookId: 327, changes: { pubdate: "2020-05-02" } });
    expect((await previewOf(server)).alreadyThere).toEqual(["pubdate"]);
  });

  it.each([
    ...STEPS.map(([method]) => [`${method} was refused`, method, refused, false] as const),
    ...STEPS.map(([method]) => [`${method} never reached Calibre`, method, dropped, false] as const),
  ])("finishes the merge after %s, with no Format sent twice", async (_, method, error) => {
    const server = shelf();
    server.failNext(method, error);
    await confirmed(server);
    const uploads = server.formatUploads.length;
    expect(await confirmed(server)).toMatchObject({ ok: true, value: { outcome: "merged" } });
    expect(await targetNow(server)).toEqual(await targetMerged());
    expect(await left(server)).toEqual([327]);
    // both Formats were on the Target Book already, unless the first one never got there
    expect(server.formatUploads.length - uploads).toBe(method === "addFormat" ? 2 : 0);
  });

  it("finishes the Fields Calibre set only in part", async () => {
    const server = shelf();
    const setFields: Writes["setFields"] = async (call) => {
      await server.setFields({ ...call, changes: { publisher: "Penguin", tags: ["Novel", "Classic"] } });
      return err(dropped);
    };
    await confirmed(server, BOTH, { writes: writesOf(server, { setFields }) });
    expect((await previewOf(server)).alreadyThere).toEqual(["publisher", "tags", "cover"]);
    await confirmed(server);
    expect(await targetNow(server)).toEqual(await targetMerged());
  });

  // Calibre stores the Fields of one write one by one, in the order sent (docs/research/write-path.md, section 9)
  it("finishes the Fields wherever Calibre was cut off between them", async () => {
    const merged = await targetMerged();
    for (let stored = 0; stored <= 8; stored += 1) {
      const server = shelf();
      let sent = 0;
      const setFields: Writes["setFields"] = async (call) => {
        const fields = Object.entries(call.changes);
        sent = fields.length;
        await server.setFields({ ...call, changes: Object.fromEntries(fields.slice(0, stored)) });
        return err({ ...dropped, status: 500 });
      };
      await confirmed(server, BOTH, { writes: writesOf(server, { setFields }) });
      expect(sent).toBe(8);
      // with all eight stored, the read confirmed the step and the merge ran to its end
      if (stored < 8) await confirmed(server);
      expect(await targetNow(server)).toEqual(merged);
      expect(await left(server)).toEqual([327]);
    }
  });

  it("refuses a Source Book that is in the trash already, and finishes with the one left", async () => {
    const server = shelf();
    await confirmed(server, BOTH, { writes: trashOnlyFirst(server) });
    expect(await run(server)).toEqual(err({ code: "book_not_found", ids: [1429], libraryId: LIBRARY }));
    expect(await confirmed(server, { targetId: 327, sourceIds: [1500] })).toMatchObject({
      ok: true,
      value: { outcome: "merged", steps: [{ step: "trash", bookIds: [1500] }] },
    });
    expect(await targetNow(server)).toEqual(await targetMerged());
  });
});
