// Use-case seam (#243): one tag change to many Books over FakeContentServer, a fake Signer and a
// fixed clock. A first call makes the Preview of each Book's tags and its Confirmation; a call with
// an accepted Confirmation writes each changed Book once, in id order, and stops at the first
// failure, so a Committed write before it is reported applied (old #213). Ticket examples 1 to 4.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { removeBooks } from "../../src/app/remove-books.js";
import { updateBooks, type UpdateBooksRequest } from "../../src/app/update-books.js";
import type { Book } from "../../src/domain/book/book.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import type { FieldChanges } from "../../src/domain/write/field-values.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const EDITED = "2026-11-30T11:59:00+00:00";
const url = "http://localhost:8080";
const LIB = "test-library";
const testLibrary = aLibrary({ id: LIB, name: LIB });
const work = aLibrary({ id: "Work", name: "Work" });

const link = (id: number) => `${url}/#book_id=${id}&library_id=${LIB}&panel=book_details`;

const book = (id: number, tags: string[], lastModified = PREVIEWED): Book =>
  aBook({ id, title: `Title ${id}`, authors: [`Author ${id}`], tags, lastModified });

interface Shelf {
  books: Book[];
  /** The book ids an exact tag search finds, by query. */
  matches?: Record<string, number[]>;
  two?: boolean;
}

function shelf({ books, matches = {}, two = false }: Shelf): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: two ? [testLibrary, work] : [testLibrary], defaultLibraryId: LIB },
    books: { [LIB]: books, [work.id]: [] },
    matches: { [LIB]: matches },
  });
}

/** Example 1: Books 1 [Python], 2 [Python, to-check], 3 []. */
const exampleOne = () => shelf({ books: [book(1, ["Python"]), book(2, ["Python", "to-check"]), book(3, [])] });

function portsOver(server: FakeContentServer) {
  return {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    items: createCategoryItems({ server }),
    signer: new FakeSigner(),
    clock: { now: () => NOW },
    settings: { serverUrl: url },
  };
}

const run = (server: FakeContentServer, request: UpdateBooksRequest, now = NOW) =>
  updateBooks({ ...portsOver(server), clock: { now: () => now } }, request);

async function previewToken(server: FakeContentServer, request: UpdateBooksRequest): Promise<string> {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
}

const accepted = (token: string) => ({ token, accepted: true });

const tagsOf = async (server: FakeContentServer, id: number) => {
  const found = await server.book(LIB, id);
  return found.ok ? found.value?.tags : found;
};

const addToCheck: UpdateBooksRequest = { ids: [1, 2, 3], addTags: ["to-check"] };

describe("updateBooks: the Preview", () => {
  it("lists Books 1 and 3 with their tags before and after, and Book 2 as unchanged (example 1)", async () => {
    const server = exampleOne();
    expect(await run(server, addToCheck)).toEqual({
      ok: true,
      value: {
        outcome: "preview",
        libraryId: LIB,
        books: [
          {
            id: 1,
            title: "Title 1",
            authors: ["Author 1"],
            link: link(1),
            tags: { before: ["Python"], after: ["Python", "to-check"] },
          },
          { id: 3, title: "Title 3", authors: ["Author 3"], link: link(3), tags: { before: [], after: ["to-check"] } },
        ],
        unchanged: [2],
        notFound: [],
        confirmation: expect.any(String) as unknown,
        expiresAt: new Date(NOW + CONFIRMATION_TTL_MS).toISOString(),
      },
    });
    expect(server.writes).toEqual([]);
  });

  it("writes the Library's Python for add_tags python, found on Book 9 outside the Selection (example 2)", async () => {
    const server = shelf({ books: [book(1, []), book(9, ["Python"])], matches: { 'tags:"=python"': [9] } });
    const result = await run(server, { ids: [1], addTags: ["python"] });
    expect(result).toMatchObject({ ok: true, value: { books: [{ id: 1, tags: { after: ["Python"] } }] } });
  });

  it("takes an added tag's spelling from another Book of the Selection without a search", async () => {
    const server = shelf({ books: [book(1, []), book(2, ["DDD"])] });
    const result = await run(server, { ids: [1, 2], addTags: ["ddd"] });
    expect([result.ok && result.value.outcome === "preview" && result.value.books, server.searches]).toEqual([
      [expect.objectContaining({ id: 1, tags: { before: [], after: ["DDD"] } })],
      [],
    ]);
  });

  it("keeps the caller's spelling of a tag the Library does not have", async () => {
    const server = shelf({ books: [book(1, ["old"])] });
    const result = await run(server, { ids: [1], addTags: ["Brand New"] });
    expect(result).toMatchObject({ ok: true, value: { books: [{ tags: { after: ["old", "Brand New"] } }] } });
    expect(server.searches.map((s) => s.query)).toEqual(['tags:"=Brand New"']);
  });

  it("removes a tag whatever its case, keeping the others in their order", async () => {
    const server = shelf({ books: [book(1, ["b", "Unread", "a"]), book(2, ["a"])] });
    const result = await run(server, { ids: [1, 2], removeTags: ["unread"] });
    expect(result).toMatchObject({
      ok: true,
      value: { books: [{ id: 1, tags: { before: ["b", "Unread", "a"], after: ["b", "a"] } }], unchanged: [2] },
    });
  });

  it("asks no Confirmation when no Book would change, and is not an error", async () => {
    const server = shelf({ books: [book(1, ["to-check"]), book(2, ["To-Check"])] });
    expect(await run(server, { ids: [1, 2, 99], addTags: ["TO-CHECK"], removeTags: ["unread"] })).toEqual({
      ok: true,
      value: { outcome: "nothing_to_change", libraryId: LIB, unchanged: [1, 2], notFound: [99] },
    });
  });

  it("lists an id that is no Book as not found while the rest go on", async () => {
    const result = await run(exampleOne(), { ids: [3, 999], addTags: ["x"] });
    expect(result).toMatchObject({ ok: true, value: { outcome: "preview", books: [{ id: 3 }], notFound: [999] } });
  });

  it("is book_not_found, naming the Library, when no id is a Book of it", async () => {
    expect(await run(exampleOne(), { ids: [998, 999], addTags: ["x"] })).toEqual(
      err({ code: "book_not_found", ids: [998, 999], libraryId: LIB }),
    );
  });

  it("refuses book_ids and query together with invalid_input, before anything is read or written", async () => {
    const server = exampleOne();
    expect(await run(server, { ...addToCheck, query: "tags:Python" })).toEqual(
      err({ code: "invalid_input", reason: "selection_both" }),
    );
    expect([server.searches, server.writes]).toEqual([[], []]);
  });

  it("is refused while more than one Library is served and the call names none (ADR-0026)", async () => {
    const server = shelf({ books: [book(1, [])], two: true });
    expect(await run(server, { ids: [1], addTags: ["x"] })).toMatchObject({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library" },
    });
  });

  it("fails with the spelling search's error, naming the Library, and writes nothing", async () => {
    const server = shelf({ books: [book(1, [])] });
    const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };
    server.failSearchWith(timeout);
    expect(await run(server, { ids: [1], addTags: ["x"] })).toEqual(err({ ...timeout, libraryId: LIB }));
  });
});

describe("updateBooks: the Confirmation", () => {
  it("writes Books 1 and 3 with one set-fields each and leaves Book 2 untouched (example 1)", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    const result = await run(server, { ...addToCheck, confirmation: accepted(token) });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "updated",
        libraryId: LIB,
        books: [
          {
            id: 1,
            title: "Title 1",
            authors: ["Author 1"],
            link: link(1),
            outcome: "applied",
            tags: { before: ["Python"], after: ["Python", "to-check"] },
            confirmedByReRead: false,
          },
          { id: 2, title: "Title 2", authors: ["Author 2"], link: link(2), outcome: "unchanged" },
          {
            id: 3,
            title: "Title 3",
            authors: ["Author 3"],
            link: link(3),
            outcome: "applied",
            tags: { before: [], after: ["to-check"] },
            confirmedByReRead: false,
          },
        ],
        notFound: [],
        retryIds: [],
      },
    });
    expect(server.writes.map((w) => [w.bookId, w.changes])).toEqual([
      [1, { tags: ["Python", "to-check"] }],
      [3, { tags: ["to-check"] }],
    ]);
  });

  it("refuses a Confirmation for add_tags a presented with add_tags b, and writes nothing (example 4)", async () => {
    const server = exampleOne();
    const token = await previewToken(server, { ids: [1], addTags: ["a"] });
    expect(await run(server, { ids: [1], addTags: ["b"], confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
    expect(server.writes).toEqual([]);
  });

  it("takes the same change in another order as the one confirmed", async () => {
    const server = exampleOne();
    const token = await previewToken(server, { ids: [1, 3], addTags: ["a", "b"] });
    const result = await run(server, { ids: [3, 1], addTags: ["b", "a"], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: true, value: { outcome: "updated", retryIds: [] } });
  });

  it("refuses a Confirmation for other book_ids than the call names", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    expect(await run(server, { ids: [1, 3], addTags: ["to-check"], confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
  });

  it("writes nothing when a previewed Book was edited before the Confirmation, and names it", async () => {
    const token = await previewToken(exampleOne(), addToCheck);
    const edited = shelf({ books: [book(1, ["Python"]), book(2, ["Python", "to-check"]), book(3, [], EDITED)] });
    expect(await run(edited, { ...addToCheck, confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "books_changed", changed: [3], gone: [], libraryId: LIB }),
    );
    expect(edited.writes).toEqual([]);
  });

  it("refuses a Confirmation past its expiry, and writes nothing", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    expect(await run(server, { ...addToCheck, confirmation: accepted(token) }, NOW + CONFIRMATION_TTL_MS)).toEqual(
      err({ code: "confirmation_invalid", reason: "expired" }),
    );
    expect(server.writes).toEqual([]);
  });

  it("refuses an altered Confirmation, and writes nothing", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    const [payload = "", signature = ""] = token.split(".");
    expect(await run(server, { ...addToCheck, confirmation: accepted(`${payload}x.${signature}`) })).toEqual(
      err({ code: "confirmation_invalid", reason: "unreadable" }),
    );
  });

  it("refuses a calibre_remove_books Confirmation for the same Books", async () => {
    const server = exampleOne();
    const removal = await removeBooks(portsOver(server), { ids: [1, 2, 3] });
    const token = removal.ok && removal.value.outcome === "preview" ? removal.value.confirmation : "";
    expect(await run(server, { ...addToCheck, confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "unreadable" }),
    );
  });

  it("writes nothing when the human declines, and names the Books that stay", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    expect(await run(server, { ...addToCheck, confirmation: { token, accepted: false } })).toEqual({
      ok: true,
      value: { outcome: "declined", libraryId: LIB, bookIds: [1, 2, 3] },
    });
    expect(server.writes).toEqual([]);
  });

  it("takes the Library from the Confirmation when the call names none, with two Libraries served", async () => {
    const server = shelf({ books: [book(1, [])], two: true });
    const token = await previewToken(server, { ids: [1], addTags: ["x"], library: LIB });
    const result = await run(server, { ids: [1], addTags: ["x"], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: true, value: { outcome: "updated", libraryId: LIB } });
  });

  it("refuses a Confirmation for another Library than the call names", async () => {
    const server = shelf({ books: [book(1, [])], two: true });
    const token = await previewToken(server, { ids: [1], addTags: ["x"], library: LIB });
    expect(await run(server, { ids: [1], addTags: ["x"], library: "Work", confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
  });
});

const five = () => shelf({ books: [1, 2, 3, 4, 5].map((id) => book(id, [])) });

describe("updateBooks: a write that fails", () => {
  const allFive: UpdateBooksRequest = { ids: [1, 2, 3, 4, 5], addTags: ["x"] };
  const refusal: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };
  const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };

  it("reports 1 and 2 applied, 3 failed with its code, 4 and 5 not attempted, retry 3 to 5 (example 3)", async () => {
    const server = new RefuseThird(five(), refusal);
    const token = await previewToken(server, allFive);
    const result = await run(server, { ...allFive, confirmation: accepted(token) });
    expect(result).toMatchObject({
      ok: true,
      value: {
        outcome: "updated",
        books: [
          { id: 1, outcome: "applied" },
          { id: 2, outcome: "applied" },
          { id: 3, outcome: "failed", error: refusal, tags: { before: [], after: ["x"] } },
          { id: 4, outcome: "not_attempted", tags: { before: [], after: ["x"] } },
          { id: 5, outcome: "not_attempted" },
        ],
        retryIds: [3, 4, 5],
      },
    });
    expect(server.attempts).toEqual([1, 2, 3]);
  });

  it("reports a Book after the stop that has nothing to change as unchanged, not to retry", async () => {
    const server = new RefuseThird(shelf({ books: [book(1, []), book(2, []), book(3, []), book(4, ["x"])] }), refusal);
    const request = { ids: [1, 2, 3, 4], addTags: ["x"] };
    const token = await previewToken(server, request);
    const result = await run(server, { ...request, confirmation: accepted(token) });
    expect(result).toMatchObject({
      ok: true,
      value: { books: [{}, {}, {}, { id: 4, outcome: "unchanged" }], retryIds: [3] },
    });
  });

  it("is applied, confirmed by re-read, when the answer was lost but the tags landed", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    server.failNext("setFields", dropped, { afterApplying: true });
    const result = await run(server, { ...addToCheck, confirmation: accepted(token) });
    expect(result).toMatchObject({
      ok: true,
      value: {
        books: [{ id: 1, outcome: "applied", confirmedByReRead: true }, { id: 2 }, { id: 3, outcome: "applied" }],
      },
    });
    expect(await tagsOf(server, 3)).toEqual(["to-check"]);
  });

  it("stops at an Unconfirmed write, which is neither applied nor to retry", async () => {
    const server = exampleOne();
    const token = await previewToken(server, addToCheck);
    server.failNext("setFields", { ...dropped, status: 500 });
    const result = await run(server, { ...addToCheck, confirmation: accepted(token) });
    expect(result).toMatchObject({
      ok: true,
      value: {
        books: [
          { id: 1, outcome: "unconfirmed", error: { ...dropped, status: 500 } },
          { id: 2, outcome: "unchanged" },
          { id: 3, outcome: "not_attempted" },
        ],
        retryIds: [3],
      },
    });
    expect(server.writes).toHaveLength(1);
  });
});

/** A Calibre that applies the first two set-fields writes and refuses the third. */
class RefuseThird extends FakeContentServer {
  readonly attempts: number[] = [];

  constructor(
    private readonly inner: FakeContentServer,
    private readonly refusal: ContentServerError,
  ) {
    super();
  }

  override libraryInfo() {
    return this.inner.libraryInfo();
  }

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    return this.inner.bookSummaries(libraryId, ids);
  }

  override search(...args: Parameters<FakeContentServer["search"]>) {
    return this.inner.search(...args);
  }

  override setFields(libraryId: string, bookId: number, changes: FieldChanges) {
    this.attempts.push(bookId);
    if (this.attempts.length === 3) return Promise.resolve(err(this.refusal));
    return this.inner.setFields(libraryId, bookId, changes);
  }
}
