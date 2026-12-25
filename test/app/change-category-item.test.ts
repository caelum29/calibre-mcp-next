// Use-case seam (#240): changeCategoryItem over FakeContentServer, for what the tool tests cannot set up:
// more carriers than one search page, a read that fails at each step, two Libraries, a Library without
// Books, and a Confirmation that comes after the item already has its new name.
import { describe, expect, it } from "vitest";
import { createCategoryItems } from "../../src/app/category-items.js";
import { changeCategoryItem, type ChangeCategoryItemRequest } from "../../src/app/change-category-item.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import type { Book } from "../../src/domain/book/book.js";
import { EVERY_HIT } from "../../src/domain/book/search.js";
import type { ContentServerError } from "../../src/domain/content-server/content-server-error.js";
import { err } from "../../src/domain/kernel/result.js";
import { canonicalItemChange } from "../../src/domain/write/category-item-change.js";
import { callDigest, issueBinding } from "../../src/domain/write/confirmation.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";
import { FakeSigner } from "../fakes/fake-signer.js";

const url = "http://localhost:8080";
const LIB = "test-library";
const rename = { action: "rename", field: "tags", item: "Fiction", newName: "Novel" } as const;

function shelf(books: Book[], matches: Record<string, number[]> = {}, others: string[] = []): FakeContentServer {
  const libraries = [LIB, ...others].map((id) => aLibrary({ id, name: id }));
  return new FakeContentServer({
    url,
    info: { libraries, defaultLibraryId: LIB },
    books: { [LIB]: books, ...Object.fromEntries(others.map((id) => [id, books])) },
    matches: { [LIB]: matches },
  });
}

const fiction = (...ids: number[]): Book[] => ids.map((id) => aBook({ id, title: `Title ${id}`, tags: ["Fiction"] }));
const oneTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

/** Runs the use-case; `read` is the server reads go through, the fake itself unless a test breaks one. */
const run = (server: FakeContentServer, request: ChangeCategoryItemRequest, read: ContentServer = server) =>
  changeCategoryItem(
    {
      server: read,
      writes: server,
      libraries: createLibraryResolver({ server }),
      items: createCategoryItems({ server: read }),
      signer: new FakeSigner(),
      clock: { now: () => Date.parse("2026-12-02T12:00:00Z") },
      settings: { serverUrl: url },
    },
    request,
  );

async function previewOf(server: FakeContentServer, request: ChangeCategoryItemRequest) {
  const report = await run(server, request);
  if (!report.ok || report.value.outcome !== "preview") throw new Error(`no Preview: ${JSON.stringify(report)}`);
  return report.value;
}

const accept = async (server: FakeContentServer, request: ChangeCategoryItemRequest) => ({
  ...request,
  confirmation: { token: (await previewOf(server, request)).confirmation, accepted: true },
});

const down: ContentServerError = { code: "unreachable", retryable: true, url };

/** `server` whose read number `n` fails, counting searches and bookSummaries together. */
function failingRead(server: FakeContentServer, n: number) {
  let reads = 0;
  const fails = (): boolean => {
    reads += 1;
    return reads === n;
  };
  const read = new Proxy<ContentServer>(server, {
    get(_target, name) {
      if (name === "search") {
        return (...args: Parameters<ContentServer["search"]>) =>
          fails() ? Promise.resolve(err(down)) : server.search(...args);
      }
      if (name === "bookSummaries") {
        return (...args: Parameters<ContentServer["bookSummaries"]>) =>
          fails() ? Promise.resolve(err(down)) : server.bookSummaries(...args);
      }
      throw new Error(`changeCategoryItem reads through ${String(name)} too`);
    },
  });
  return { read, failed: () => reads >= n };
}

describe("changeCategoryItem", () => {
  it("binds and changes every carrier past one search page, and lists the first 20", async () => {
    const server = shelf(fiction(...oneTo(1001)));

    const preview = await previewOf(server, rename);
    const done = await run(server, { ...rename, confirmation: { token: preview.confirmation, accepted: true } });

    expect([preview.bookCount, preview.books.map(({ id }) => id)]).toEqual([1001, oneTo(20)]);
    expect(done).toMatchObject({ ok: true, value: { outcome: "applied", bookCount: 1001, bookIds: oneTo(1001) } });
  });

  it("reads the carriers with one search", async () => {
    const server = shelf(fiction(1, 2));

    await previewOf(server, rename);

    expect(server.searches.filter(({ limit }) => limit === EVERY_HIT)).toHaveLength(1);
  });

  it("stops at an empty page when Books lost the item while it paged", async () => {
    const server = shelf(fiction(1, 2));
    const shrinking = new Proxy<ContentServer>(server, {
      get: (_target, name) =>
        name === "search"
          ? async (...args: Parameters<ContentServer["search"]>) => {
              const page = await server.search(...args);
              return page.ok && args[2].limit === 1000 ? { ok: true, value: { ...page.value, total: 5 } } : page;
            }
          : server.bookSummaries.bind(server),
    });

    expect(await run(server, rename, shrinking)).toMatchObject({ ok: true, value: { bookCount: 2 } });
  });

  it.each([
    { title: "a Preview of a built-in Field", request: rename, confirm: false },
    { title: "a Preview of a custom column", request: { ...rename, field: "#shelf", item: "desk" }, confirm: false },
    { title: "a confirmed call", request: rename, confirm: true },
  ])("fails with the read that failed and writes nothing: $title", async ({ request, confirm }) => {
    const shelfColumn = { key: "#shelf", name: "Shelf", datatype: "text" as const, value: "desk" };
    const server = shelf([aBook({ id: 1, tags: ["Fiction"], customFields: [shelfColumn] })]);
    const call = confirm ? await accept(server, request) : request;
    const errors: unknown[] = [];
    for (let n = 1; ; n += 1) {
      const { read, failed } = failingRead(server, n);
      // Sequential on purpose: each run breaks the next read.
      const report = await run(server, call, read);
      if (!failed()) break;
      errors.push(report);
      expect(server.itemChanges).toEqual([]);
    }

    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(new Set(errors.map((report) => JSON.stringify(report)))).toEqual(
      new Set([JSON.stringify(err({ ...down, libraryId: LIB }))]),
    );
  });

  it("supports only the built-in Fields in a Library without Books", async () => {
    expect(await run(shelf([]), { ...rename, field: "#shelf" })).toMatchObject({
      error: { reason: "unsupported_field", supported: ["tags", "series", "publisher", "authors"] },
    });
  });

  it("asks which Library a first call means when two are served, and refuses a Confirmation of the other", async () => {
    const server = shelf(fiction(1), {}, ["other"]);

    expect(await run(server, rename)).toMatchObject({ ok: false, error: { code: "library_not_found" } });
    const call = await accept(server, { ...rename, library: LIB });
    expect(await run(server, { ...call, library: "other" })).toMatchObject({
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
    expect(await run(server, { ...call, library: "none" })).toMatchObject({ error: { code: "library_not_found" } });
    expect(await run(server, { ...call, library: undefined })).toMatchObject({ value: { outcome: "applied" } });
  });

  it("refuses an empty item and an unclosed query before any request", async () => {
    const server = shelf(fiction(1));

    expect(await run(server, { ...rename, item: "" })).toMatchObject({ error: { reason: "empty_item" } });
    expect(await run(server, { ...rename, query: '"a' })).toMatchObject({
      error: { code: "invalid_query", retryable: false, reason: "its quotes or parentheses do not close" },
    });
    expect(server.searches).toEqual([]);
  });

  it("refuses a separator in a tag's new name even while the Content Server is down", async () => {
    const server = shelf(fiction(1));
    server.failWith(down);

    expect(await run(server, { ...rename, newName: "a, b" })).toMatchObject({
      error: { reason: "separator_in_new_name" },
    });
  });

  it("reads no Book to learn the custom columns when the Field is a built-in one", async () => {
    const server = shelf(fiction(1));

    await previewOf(server, rename);

    expect(server.searches.map(({ query }) => query)).not.toContain("");
  });

  it("passes on Calibre's refusal as it is, with no read after it", async () => {
    const server = shelf(fiction(1));
    const call = await accept(server, rename);
    const refused = { code: "server_error", retryable: false, url, status: 200, reason: "no such item" } as const;
    server.failNext("changeCategoryItem", refused);

    expect(await run(server, call)).toEqual(err({ ...refused, libraryId: LIB }));
  });

  it("has nothing to change when the item got its new case between the Preview and the yes", async () => {
    const server = shelf(fiction(1));
    const call = await accept(server, { ...rename, newName: "fiction" });
    await server.changeCategoryItem(LIB, { action: "rename", field: "tags", item: "Fiction", newName: "fiction" });

    expect(await run(server, call)).toMatchObject({ value: { outcome: "nothing_to_change" } });
    expect(server.itemChanges).toHaveLength(1);
  });

  it("says a query is ignored only when it is", async () => {
    const server = shelf(fiction(1, 2), { "id:1": [1] });
    const ignored = async (over: Partial<ChangeCategoryItemRequest>) =>
      (await previewOf(server, { ...rename, ...over })).ignoredQuery;

    expect(await ignored({})).toBeUndefined();
    expect(await ignored({ query: "id:1" })).toBeUndefined();
    expect(await ignored({ query: "id:1", newName: "fiction" })).toBe("id:1");
  });

  it("checks a lost answer among the Books of the query alone", async () => {
    const server = shelf(fiction(1, 2), { "id:1": [1] });
    const call = await accept(server, { ...rename, query: "id:1" });
    server.failNext(
      "changeCategoryItem",
      { code: "write_unconfirmed", retryable: false, url },
      { afterApplying: true },
    );

    expect(await run(server, call)).toMatchObject({
      value: { outcome: "applied", bookCount: 1, confirmedByReRead: true },
    });
  });
});

describe("changeCategoryItem's Search hints (#639)", () => {
  const UNKNOWN = "genre:x or tags:python";
  const found = `tags:"=Fiction" and (${UNKNOWN})`;
  const genre = expect.stringMatching(/^`genre:` is not a Field .* Nearest: tags:\.$/);
  const search = { ...rename, query: UNKNOWN };

  it("gives a Preview the hints of its query", async () => {
    const server = shelf(fiction(1, 2), { [found]: [1] });

    expect((await previewOf(server, search)).hints).toEqual([genre]);
  });

  it("gives the new Preview after other Books the hints too", async () => {
    const call = await accept(shelf(fiction(1, 2), { [found]: [1] }), search);

    expect(await run(shelf(fiction(1, 2), { [found]: [1, 2] }), call)).toMatchObject({
      value: { outcome: "preview", changedSincePreview: true, hints: [genre] },
    });
  });

  it("gives category_item_not_found the hints when the query finds none of the item's Books", async () => {
    const report = await run(shelf(fiction(1, 2)), search);

    expect(report).toMatchObject({ error: { code: "category_item_not_found", elsewhere: 2, hints: [genre] } });
  });

  it("gives no hints, and reads no search term, when no Book at all carries the item", async () => {
    const server = shelf(fiction(1));
    const report = await run(server, { ...search, item: "Nothing" });

    expect(report).toMatchObject({ error: { code: "category_item_not_found", elsewhere: 0 } });
    expect(report).not.toHaveProperty("error.hints");
    expect(server.searchTermCalls).toEqual([]);
  });

  it("has no hints field when the query has nothing to hint", async () => {
    const server = shelf(fiction(1, 2), { 'tags:"=Fiction" and (id:1)': [1] });

    expect(await previewOf(server, { ...rename, query: "id:1" })).not.toHaveProperty("hints");
    expect(await run(server, { ...rename, query: "id:9" })).not.toHaveProperty("error.hints");
  });

  it("leaves filler words unhinted, as a write Selection does", async () => {
    const server = shelf(fiction(1, 2), { 'tags:"=Fiction" and (the books)': [1] });

    expect(await previewOf(server, { ...rename, query: "the books" })).not.toHaveProperty("hints");
  });

  it("gives no hints when only the case changes, since the query is ignored", async () => {
    const server = shelf(fiction(1, 2));

    expect(await previewOf(server, { ...search, newName: "fiction" })).not.toHaveProperty("hints");
    expect(server.searchTermCalls).toEqual([]);
  });

  it("gives no hints on a declined change", async () => {
    const call = await accept(shelf(fiction(1, 2), { [found]: [1] }), search);
    const server = shelf(fiction(1, 2), { [found]: [1] });

    const done = await run(server, { ...call, confirmation: { ...call.confirmation, accepted: false } });

    expect(done).toMatchObject({ value: { outcome: "declined" } });
    expect(done).not.toHaveProperty("value.hints");
    expect(server.searchTermCalls).toEqual([]);
  });

  it("applies the yes to a hinted Preview even when the hint can no longer be read", async () => {
    const server = shelf(fiction(1, 2), { [found]: [1] });
    const call = await accept(server, search);
    server.failSearchTermsWith(down);

    const done = await run(server, call);

    expect(done).toMatchObject({ value: { outcome: "applied", bookIds: [1] } });
    expect(done).not.toHaveProperty("value.hints");
  });
});

describe("changeCategoryItem's regex parentheses (#647, ADR-0042)", () => {
  const WRITTEN = String.raw`tags:"~^scanned \(no text\)$"`;
  const SENT = String.raw`tags:"~^scanned \\(no text\\)$"`;
  const carriers = `tags:"=Fiction" and (${SENT})`;
  /** Calibre finds Book 1 only by the sent expression; the written one finds nothing. */
  const scanned = () => shelf(fiction(1, 2), { [SENT]: [1], [carriers]: [1] });
  const lost = { code: "write_unconfirmed", retryable: false, url } as const;
  const removal = { action: "remove", field: "tags", item: "Fiction", query: WRITTEN } as const;
  const renaming = { ...rename, query: WRITTEN } as const;

  it.each([renaming, removal])(
    "sends the rewritten query to every carrier search and the write: $action",
    async (change) => {
      const server = scanned();

      const call = await accept(server, change);
      const done = await run(server, call);

      expect(done).toMatchObject({ ok: true, value: { outcome: "applied", bookCount: 1, bookIds: [1] } });
      expect(server.searches.filter(({ limit }) => limit === EVERY_HIT).map(({ query }) => query)).toEqual([
        carriers,
        carriers,
      ]);
      expect(server.itemChanges).toMatchObject([{ action: change.action, query: SENT }]);
    },
  );

  it.each([renaming, removal])("searches with it again after a lost answer: $action", async (change) => {
    const server = scanned();
    const call = await accept(server, change);
    server.failNext("changeCategoryItem", lost);

    const done = await run(server, call);

    expect(server.searches.at(-1)).toMatchObject({ query: carriers, limit: 1 });
    expect(done).toMatchObject({ ok: false, error: { code: "write_unconfirmed", bookCount: 1 } });
  });

  it("accepts a Confirmation bound to the call as written, as one issued before the rewrite was", async () => {
    const signer = new FakeSigner();
    const issued = issueBinding(
      signer,
      {
        purpose: "remove_category_item",
        shape: "carriers",
        libraryId: LIB,
        call: callDigest(signer, { change: canonicalItemChange(removal) }),
        bookIds: [1],
      },
      Date.parse("2026-12-02T12:00:00Z"),
    );

    const done = await run(scanned(), { ...removal, confirmation: { token: issued.token, accepted: true } });

    expect(done).toMatchObject({ ok: true, value: { outcome: "applied", bookIds: [1] } });
  });
});
