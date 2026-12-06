// Added after the #243 mutation run: the reads of updateBooks that fail, a Book gone before the
// Confirmation, the write order, and the one read after a write with no answer (ADR-0027), which
// compares tags as Calibre stores them and never takes a vanished Book for an applied one.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import type { SetFieldsCall } from "../../src/app/ports/content-server.js";
import type { FieldChanges } from "../../src/domain/write/field-values.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const url = "http://localhost:8080";
const LIB = "test-library";
const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };

const book = (id: number, tags: string[]): Book => aBook({ id, title: `Title ${id}`, tags });

function shelf(books: Book[], matches: Record<string, number[]> = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: [aLibrary({ id: LIB, name: LIB })], defaultLibraryId: LIB },
    books: { [LIB]: books },
    matches: { [LIB]: matches },
  });
}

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
  return { ...request, confirmation: { token: preview.value.confirmation, accepted: true } };
}

/** A Calibre whose Book summaries answer only while `answering` is true, and count their calls. */
class Summaries extends FakeContentServer {
  answering = true;
  calls = 0;
  /** Ids whose summary read fails even while answering. */
  readonly failing = new Set<number>();
  /** What the next set-fields does instead of a plain write. */
  onWrite: ((libraryId: string, bookId: number, changes: FieldChanges) => Promise<void>) | undefined;

  constructor(private readonly inner: FakeContentServer) {
    super();
  }

  override libraryInfo() {
    return this.answering ? this.inner.libraryInfo() : Promise.resolve(err(timeout));
  }

  override search(...args: Parameters<FakeContentServer["search"]>) {
    return this.inner.search(...args);
  }

  override book(libraryId: string, id: number) {
    return this.inner.book(libraryId, id);
  }

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    this.calls++;
    if (!this.answering || ids.some((id) => this.failing.has(id))) return Promise.resolve(err(timeout));
    return this.inner.bookSummaries(libraryId, ids);
  }

  override setFields(call: SetFieldsCall) {
    if (!this.onWrite) return this.inner.setFields(call);
    return this.onWrite(call.libraryId, call.bookId, call.changes).then(() => err(dropped));
  }

  override deleteBooks(libraryId: string, ids: readonly number[]) {
    return this.inner.deleteBooks(libraryId, ids);
  }
}

describe("updateBooks: reads that fail", () => {
  it("fails the Preview with the summaries' error, naming the Library", async () => {
    const server = new Summaries(shelf([book(1, [])]));
    server.failing.add(1);
    expect(await run(server, { ids: [1], addTags: ["x"] })).toEqual(err({ ...timeout, libraryId: LIB }));
  });

  it("fails the Preview when the read of the Book that spells a tag fails", async () => {
    const server = new Summaries(shelf([book(1, []), book(9, ["Python"])], { 'tags:"=python"': [9] }));
    server.failing.add(9);
    expect(await run(server, { ids: [1], addTags: ["python"] })).toEqual(err({ ...timeout, libraryId: LIB }));
  });

  it("keeps the caller's spelling when the tag search finds a Book that is gone", async () => {
    const server = shelf([book(1, [])], { 'tags:"=python"': [77] });
    expect(await run(server, { ids: [1], addTags: ["python"] })).toMatchObject({
      ok: true,
      value: { books: [{ tags: { after: ["python"] } }] },
    });
  });

  it("reads no Book for a tag the Library does not have", async () => {
    const server = new Summaries(shelf([book(1, [])]));
    await run(server, { ids: [1], addTags: ["brand-new"] });
    expect(server.calls).toBe(1);
  });

  it("fails the Confirmation with the re-read's error and writes nothing", async () => {
    const inner = shelf([book(1, [])]);
    const server = new Summaries(inner);
    const request = await confirmed(server, { ids: [1], addTags: ["x"] });
    server.failing.add(1);
    expect(await run(server, request)).toEqual(err({ ...timeout, libraryId: LIB }));
    expect(inner.writes).toEqual([]);
  });

  it("fails the Confirmation with the spelling search's error and writes nothing", async () => {
    const server = shelf([book(1, [])]);
    const request = await confirmed(server, { ids: [1], addTags: ["x"] });
    server.failSearchWith(timeout);
    expect(await run(server, request)).toEqual(err({ ...timeout, libraryId: LIB }));
    expect(server.writes).toEqual([]);
  });

  it("fails the Confirmation with library info's error, not as a refused Confirmation", async () => {
    const server = new Summaries(shelf([book(1, [])]));
    const request = await confirmed(server, { ids: [1], addTags: ["x"] });
    server.answering = false;
    expect(await run(server, request)).toMatchObject({ ok: false, error: { code: "timeout" } });
  });
});

describe("updateBooks: the Selection at Apply", () => {
  it("writes nothing when a previewed Book is gone before the Confirmation, and names it", async () => {
    const server = shelf([book(1, []), book(2, [])]);
    const request = await confirmed(server, { ids: [1, 2], addTags: ["x"] });
    await server.deleteBooks(LIB, [2]);
    expect(await run(server, request)).toEqual(
      err({ code: "confirmation_invalid", reason: "books_changed", changed: [], gone: [2], libraryId: LIB }),
    );
    expect(server.writes).toEqual([]);
  });

  it("lists the Preview's Books in id order whatever order the call names them in (code review)", async () => {
    const result = await run(shelf([book(1, []), book(2, []), book(3, [])]), { ids: [3, 1, 2], addTags: ["x"] });
    expect(result.ok && result.value.outcome === "preview" && result.value.books.map((b) => b.id)).toEqual([1, 2, 3]);
  });

  it("writes the Books in id order whatever order the call names them in", async () => {
    const server = shelf([book(1, []), book(2, []), book(3, [])]);
    await run(server, await confirmed(server, { ids: [3, 1, 2], addTags: ["x"] }));
    expect(server.writes.map((w) => w.bookId)).toEqual([1, 2, 3]);
  });
});

describe("updateBooks: the read after a write with no answer", () => {
  it("is applied when Calibre stored the tags in another order", async () => {
    const inner = shelf([book(1, ["b"])]);
    const server = new Summaries(inner);
    const request = await confirmed(server, { ids: [1], addTags: ["a"] });
    server.onWrite = async (libraryId, bookId) => {
      await inner.setFields({ libraryId, bookId, changes: { tags: ["a", "b"] } });
    };
    expect(await run(server, request)).toMatchObject({
      ok: true,
      value: { books: [{ outcome: "applied", confirmedByReRead: true }] },
    });
  });

  it("is an Unconfirmed write when the Book is gone, even when the change empties its tags", async () => {
    const inner = shelf([book(1, ["unread"])]);
    const server = new Summaries(inner);
    const request = await confirmed(server, { ids: [1], removeTags: ["unread"] });
    server.onWrite = async (libraryId, bookId) => {
      await inner.deleteBooks(libraryId, [bookId]);
    };
    expect(await run(server, request)).toMatchObject({
      ok: true,
      value: { books: [{ id: 1, outcome: "unconfirmed" }], retryIds: [] },
    });
  });
});
