// Use-case seam (#34): remove Books over FakeContentServer, a fake Signer and a fixed clock. A
// first call makes the Preview and its Confirmation; a call with an accepted Confirmation removes
// exactly the previewed Books, unless one changed or vanished; a declined one removes nothing. A
// removal with no answer is checked by one read (ADR-0027). Examples from the ticket and the Old
// server's remove-book tests (#519, #584).
import { describe, expect, it } from "vitest";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { removeBooks, type RemoveBooksRequest } from "../../src/app/remove-books.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err, type Result } from "../../src/domain/kernel/result.js";
import { CONFIRMATION_TTL_MS } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const EDITED = "2026-11-30T11:59:00+00:00";
const url = "http://localhost:8080";
const testLibrary = aLibrary({ id: "test-library", name: "test-library" });
const work = aLibrary({ id: "Work", name: "Work" });

const link = (id: number, library = "test-library") => `${url}/#book_id=${id}&library_id=${library}&panel=book_details`;

interface Shelf {
  /** Book 4's last_modified: a later one is Book 4 edited after the Preview. */
  book4?: string;
  /** Serve the Work Library too. */
  two?: boolean;
}

/** test-library with Book 3 (Sherlock Holmes) and Book 4 (The Federalist Papers). */
function shelf({ book4 = PREVIEWED, two = false }: Shelf = {}): FakeContentServer {
  return new FakeContentServer({
    info: { libraries: two ? [testLibrary, work] : [testLibrary], defaultLibraryId: testLibrary.id },
    books: {
      [testLibrary.id]: [
        aBook({
          id: 3,
          title: "The Adventures of Sherlock Holmes",
          authors: ["Arthur Conan Doyle"],
          lastModified: PREVIEWED,
        }),
        aBook({
          id: 4,
          title: "The Federalist Papers",
          authors: ["Alexander Hamilton", "John Jay"],
          lastModified: book4,
        }),
      ],
      [work.id]: [],
    },
  });
}

function portsOver(server: FakeContentServer, now = NOW, signer = new FakeSigner()) {
  return {
    server,
    writes: server,
    libraries: createLibraryResolver({ server }),
    signer,
    clock: { now: () => now },
    settings: { serverUrl: url },
  };
}

const run = (server: FakeContentServer, request: RemoveBooksRequest, now = NOW) =>
  removeBooks(portsOver(server, now), request);

/** The Confirmation token of a Preview the call made, or a failure of the test. */
async function previewToken(server: FakeContentServer, request: RemoveBooksRequest): Promise<string> {
  const preview = await run(server, request);
  if (!preview.ok || preview.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(preview)}`);
  return preview.value.confirmation;
}

const accepted = (token: string) => ({ token, accepted: true });

const remaining = async (server: FakeContentServer, ids: number[]) => {
  const found: Result<{ id: number }[], ContentServerError> = await server.bookSummaries("test-library", ids);
  return found.ok ? found.value.map((b) => b.id) : found;
};

describe("removeBooks: the Preview", () => {
  it("lists each Book with its title, authors and web UI link, with a Confirmation, and removes nothing", async () => {
    const server = shelf();
    const result = await run(server, { ids: [3, 4], library: "test-library" });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "preview",
        libraryId: "test-library",
        books: [
          { id: 3, title: "The Adventures of Sherlock Holmes", authors: ["Arthur Conan Doyle"], link: link(3) },
          { id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay"], link: link(4) },
        ],
        notFound: [],
        confirmation: expect.any(String) as unknown,
        expiresAt: new Date(NOW + CONFIRMATION_TTL_MS).toISOString(),
      },
    });
    expect(server.deletions).toEqual([]);
  });

  it("lists the Books it found and reports an unknown id as not found, not as a failure", async () => {
    const result = await run(shelf(), { ids: [3, 999] });
    expect(result).toMatchObject({ ok: true, value: { outcome: "preview", books: [{ id: 3 }], notFound: [999] } });
  });

  it("lists a Book asked for twice once", async () => {
    const result = await run(shelf(), { ids: [3, 3, 4] });
    expect(result.ok && result.value.outcome === "preview" && result.value.books.map((b) => b.id)).toEqual([3, 4]);
  });

  it("is book_not_found, naming the Library, when no id is a Book of it", async () => {
    expect(await run(shelf(), { ids: [998, 999] })).toEqual(
      err({ code: "book_not_found", ids: [998, 999], libraryId: "test-library" }),
    );
  });

  it("is refused while more than one Library is served and the call names none (ADR-0026)", async () => {
    expect(await run(shelf({ two: true }), { ids: [3] })).toMatchObject({
      ok: false,
      error: { code: "library_not_found", reason: "write_needs_library" },
    });
  });
});

describe("removeBooks: the Confirmation", () => {
  it("removes both previewed Books to Calibre's trash once the human accepts", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4], library: "test-library" });
    const result = await run(server, { ids: [3, 4], library: "test-library", confirmation: accepted(token) });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "removed",
        libraryId: "test-library",
        books: [
          { id: 3, title: "The Adventures of Sherlock Holmes", authors: ["Arthur Conan Doyle"], link: link(3) },
          { id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay"], link: link(4) },
        ],
        notFound: [],
        confirmedByReRead: false,
      },
    });
    expect([server.deletions, await remaining(server, [3, 4])]).toEqual([
      [{ libraryId: "test-library", bookIds: [3, 4] }],
      [],
    ]);
  });

  it("removes nothing when the human declines, and names the Books that stay", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4] });
    const result = await run(server, { ids: [3, 4], confirmation: { token, accepted: false } });
    expect(result).toEqual({
      ok: true,
      value: { outcome: "declined", libraryId: "test-library", bookIds: [3, 4] },
    });
    expect(server.deletions).toEqual([]);
  });

  it("removes nothing when a previewed Book was edited before the Confirmation, and names it", async () => {
    const token = await previewToken(shelf(), { ids: [3, 4] });
    const edited = shelf({ book4: EDITED });
    const result = await run(edited, { ids: [3, 4], confirmation: accepted(token) });
    expect(result).toEqual(
      err({ code: "confirmation_invalid", reason: "books_changed", changed: [4], gone: [], libraryId: "test-library" }),
    );
    expect(edited.deletions).toEqual([]);
  });

  it("removes nothing when a previewed Book is gone before the Confirmation, and names it", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4] });
    await server.deleteBooks("test-library", [3]);
    const result = await run(server, { ids: [3, 4], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: false, error: { reason: "books_changed", changed: [], gone: [3] } });
    expect(server.deletions).toHaveLength(1);
  });

  it("refuses a Confirmation with a forged id list and removes nothing", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3] });
    const [payload = "", signature = ""] = token.split(".");
    const forged = `${payload.slice(0, -2)}xx.${signature}`;
    expect(await run(server, { ids: [3], confirmation: accepted(forged) })).toEqual(
      err({ code: "confirmation_invalid", reason: "unreadable" }),
    );
    expect(server.deletions).toEqual([]);
  });

  it("refuses a Confirmation past its expiry and removes nothing", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3] });
    expect(await run(server, { ids: [3], confirmation: accepted(token) }, NOW + CONFIRMATION_TTL_MS)).toEqual(
      err({ code: "confirmation_invalid", reason: "expired" }),
    );
    expect(server.deletions).toEqual([]);
  });

  it("refuses a Confirmation for other ids than the call names", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4] });
    expect(await run(server, { ids: [3], confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
    expect(server.deletions).toEqual([]);
  });

  it("removes only the Books the Preview found, and still reports the unknown id", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 999] });
    const result = await run(server, { ids: [3, 999], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: true, value: { outcome: "removed", books: [{ id: 3 }], notFound: [999] } });
    expect(server.deletions).toEqual([{ libraryId: "test-library", bookIds: [3] }]);
  });

  it("takes the Library from the Confirmation when the call names none, with two Libraries served", async () => {
    const server = shelf({ two: true });
    const token = await previewToken(server, { ids: [3], library: "test-library" });
    const result = await run(server, { ids: [3], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: true, value: { outcome: "removed", libraryId: "test-library" } });
  });

  it("refuses a Confirmation for another Library than the call names", async () => {
    const server = shelf({ two: true });
    const token = await previewToken(server, { ids: [3], library: "test-library" });
    expect(await run(server, { ids: [3], library: "Work", confirmation: accepted(token) })).toEqual(
      err({ code: "confirmation_invalid", reason: "other_call" }),
    );
    expect(server.deletions).toEqual([]);
  });
});

describe("removeBooks: a removal Calibre did not confirm", () => {
  const dropped: ContentServerError = { code: "write_unconfirmed", retryable: false, url };

  it("is a Committed write, confirmed by re-read, when the answer was lost but the Books are gone", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4] });
    server.failNext("deleteBooks", dropped, { afterApplying: true });
    const result = await run(server, { ids: [3, 4], confirmation: accepted(token) });
    expect(result).toMatchObject({ ok: true, value: { outcome: "removed", confirmedByReRead: true } });
    expect(server.deletions).toHaveLength(1);
  });

  it("stays an Unconfirmed write, naming the Books still there, when the re-read finds them", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3, 4] });
    server.failNext("deleteBooks", { ...dropped, status: 500 });
    expect(await run(server, { ids: [3, 4], confirmation: accepted(token) })).toEqual(
      err({ ...dropped, status: 500, gone: [], remaining: [3, 4], libraryId: "test-library" }),
    );
  });

  it("names the Books gone and the Books still there when only some went", async () => {
    const server = new HalfDelete(shelf());
    const token = await previewToken(server, { ids: [3, 4] });
    expect(await run(server, { ids: [3, 4], confirmation: accepted(token) })).toMatchObject({
      ok: false,
      error: { code: "write_unconfirmed", gone: [3], remaining: [4] },
    });
  });

  it("is write_access_denied, naming the Library, when Calibre refuses the removal", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3] });
    const refusal: ContentServerError = { code: "write_access_denied", retryable: false, url, reason: "read-only" };
    server.failNext("deleteBooks", refusal);
    expect(await run(server, { ids: [3], confirmation: accepted(token) })).toEqual(
      err({ ...refusal, libraryId: "test-library" }),
    );
  });
});

describe("removeBooks: a read that fails", () => {
  const timeout: ContentServerError = { code: "timeout", retryable: true, url, attempts: 3 };

  it("fails the Preview with the read's error, naming the Library", async () => {
    expect(await run(new SummariesFail(shelf()), { ids: [3] })).toEqual(err({ ...timeout, libraryId: "test-library" }));
  });

  it("fails the Confirmation with the re-read's error, naming the Library, and removes nothing", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3] });
    const failing = new SummariesFail(server);
    expect(await run(failing, { ids: [3], confirmation: accepted(token) })).toEqual(
      err({ ...timeout, libraryId: "test-library" }),
    );
    expect(server.deletions).toEqual([]);
  });

  it("fails the Confirmation with library info's error, not as a refused Confirmation", async () => {
    const server = shelf();
    const token = await previewToken(server, { ids: [3] });
    server.failWith(timeout);
    expect(await run(server, { ids: [3], confirmation: accepted(token) })).toMatchObject({
      ok: false,
      error: { code: "timeout" },
    });
  });
});

/** A Calibre whose Book summaries time out while everything else answers. */
class SummariesFail extends FakeContentServer {
  constructor(private readonly inner: FakeContentServer) {
    super();
  }

  override libraryInfo() {
    return this.inner.libraryInfo();
  }

  override bookSummaries() {
    return Promise.resolve(err<ContentServerError>({ code: "timeout", retryable: true, url, attempts: 3 }));
  }
}

/** A Calibre that moves the first Book to its trash and loses the connection before the rest. */
class HalfDelete extends FakeContentServer {
  constructor(private readonly inner: FakeContentServer) {
    super();
  }

  override libraryInfo() {
    return this.inner.libraryInfo();
  }

  override bookSummaries(libraryId: string, ids: readonly number[]) {
    return this.inner.bookSummaries(libraryId, ids);
  }

  override async deleteBooks(libraryId: string, ids: readonly number[]) {
    await this.inner.deleteBooks(libraryId, ids.slice(0, 1));
    return err<ContentServerError>({ code: "write_unconfirmed", retryable: false, url });
  }
}
