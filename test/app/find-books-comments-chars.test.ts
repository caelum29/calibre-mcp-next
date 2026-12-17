// Use-case seam (#681): `comments_chars` of calibre_find_books: its Cursor member, its refusals and
// the page budget, which is judged on the call's own `limit`.
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { findBooks, type FindBooksRequest } from "../../src/app/find-books.js";
import { createLibraryResolver } from "../../src/app/library-resolver.js";
import { aBook, aLibrary } from "../fakes/builders.js";
import { FakeContentServer } from "../fakes/fake-content-server.js";

const myBooks = aLibrary({ id: "My_Books", name: "My Books" });

function over() {
  const server = new FakeContentServer({
    info: { libraries: [myBooks], defaultLibraryId: myBooks.id },
    books: { [myBooks.id]: ["Alpha", "Beta", "Delta", "Gamma"].map((title) => aBook({ title, comments: "x" })) },
  });
  const libraries = createLibraryResolver({ server });
  const resolves = vi.spyOn(libraries, "resolve");
  const searches = vi.spyOn(server, "search");
  const requests = () => ({ resolve: resolves.mock.calls.length, search: searches.mock.calls.length });
  return { ports: { server, libraries }, requests };
}

const find = (request: Partial<FindBooksRequest>) =>
  findBooks(over().ports, { limit: 2, include: undefined, ...request });
const comments = { include: "comments" };

async function cursorOf(request: Partial<FindBooksRequest>): Promise<string> {
  const found = await find({ ...comments, ...request });
  if (!found.ok || found.value.nextCursor === null) throw new Error(JSON.stringify(found));
  return found.value.nextCursor;
}

const members = (cursor: string) =>
  z.object({ o: z.number(), c: z.number() }).parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));

describe("findBooks: comments_chars", () => {
  it.each([20, 1000])("shows Comments at %i characters", async (commentsChars) => {
    expect(await find({ ...comments, commentsChars })).toMatchObject({ ok: true, value: { commentsChars } });
  });

  it.each([19, 1001])("refuses %i as out_of_range, before any request", async (commentsChars) => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { ...comments, commentsChars, limit: 2 });
    expect(found).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "comments_chars_range", commentsChars },
    });
    expect(requests()).toEqual({ resolve: 0, search: 0 });
  });

  it.each([undefined, "rating", "title"])("refuses comments_chars with include %j", async (include) => {
    expect(await find({ include, commentsChars: 300 })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "comments_chars_without_comments" },
    });
  });

  it.each([
    [10, 1000],
    [50, 200],
  ])("accepts limit %i at %i characters, 10,000 in all", async (limit, commentsChars) => {
    expect((await find({ ...comments, limit, commentsChars })).ok).toBe(true);
  });

  it("refuses 10,001 characters in all, before any request", async () => {
    const { ports, requests } = over();
    const found = await findBooks(ports, { ...comments, limit: 73, commentsChars: 137 });
    expect(found).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "comments_chars_budget", commentsChars: 137, limit: 73 },
    });
    expect(requests()).toEqual({ resolve: 0, search: 0 });
  });

  it.each([19, 300, 1000])("ignores comments_chars %i for limit 0", async (commentsChars) => {
    expect(await find({ commentsChars, limit: 0 })).toMatchObject({ ok: true, value: { total: 4, books: [] } });
  });
});

describe("findBooks: comments_chars and the Cursor", () => {
  const refused = { ok: false, error: { code: "invalid_cursor", reason: "other_search", commentsChars: "alone" } };

  it("takes the Cursor's when the call omits it", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    expect(await find({ cursor, include: undefined })).toMatchObject({
      ok: true,
      value: { offset: 2, commentsChars: 300 },
    });
  });

  it("continues when the call repeats it", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    expect(await find({ cursor, commentsChars: 300, include: undefined })).toMatchObject({
      ok: true,
      value: { offset: 2, commentsChars: 300 },
    });
  });

  it("carries it on to the Cursor of the next page", async () => {
    const first = await cursorOf({ commentsChars: 300, limit: 1 });
    const second = await cursorOf({ cursor: first, limit: 1, include: undefined });
    expect(members(second)).toEqual({ o: 2, c: 300 });
  });

  it.each([
    [300, 400],
    [300, 150],
    [undefined, 400],
  ])("refuses a Cursor of %j repeated with %i as other_search", async (issued, repeated) => {
    const cursor = await cursorOf({ commentsChars: issued });
    expect(await find({ cursor, commentsChars: repeated, include: undefined })).toEqual(refused);
  });

  it("says the query differs too", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    expect(await find({ cursor, commentsChars: 400, query: "title:other", include: undefined })).toMatchObject({
      error: { reason: "other_search", commentsChars: "with_others" },
    });
  });

  it("continues a Cursor without the member, repeated with the default", async () => {
    const cursor = await cursorOf({});
    expect(await find({ cursor, commentsChars: 150, include: undefined })).toMatchObject({
      ok: true,
      value: { offset: 2 },
    });
  });

  it("refuses comments_chars with a Cursor whose include has no comments", async () => {
    const cursor = await cursorOf({ include: "rating" });
    expect(await find({ cursor, commentsChars: 300, include: undefined })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "comments_chars_without_comments" },
    });
  });

  it("refuses an out-of-range value beside a Cursor as invalid_input", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    expect(await find({ cursor, commentsChars: 19, include: undefined })).toMatchObject({
      error: { code: "invalid_input", reason: "comments_chars_range" },
    });
  });

  it("continues page 2 at the size of page 1", async () => {
    const cursor = await cursorOf({ commentsChars: 1000, limit: 2 });
    expect((await find({ cursor, limit: 2, include: undefined })).ok).toBe(true);
  });

  it("judges the budget on the call's own limit, with the Cursor's comments_chars", async () => {
    const cursor = await cursorOf({ commentsChars: 1000, limit: 2 });
    expect(await find({ cursor, limit: 11, include: undefined })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "comments_chars_budget", commentsChars: 1000, limit: 11 },
    });
  });

  it("gives a count from a Cursor that carries comments_chars", async () => {
    const cursor = await cursorOf({ commentsChars: 1000 });
    expect(await find({ cursor, limit: 0, include: undefined })).toMatchObject({ ok: true, value: { books: [] } });
  });

  // The token as the server issued it before #681, written out: it has no member for comments_chars.
  const old = Buffer.from(
    JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", i: "comments", k: "calibre_find_books" }),
  ).toString("base64url");

  it("continues a Cursor issued before comments_chars existed, at the default", async () => {
    const found = await find({ cursor: old, include: undefined });
    expect(found).toMatchObject({ ok: true, value: { offset: 2, include: "comments" } });
    expect(found.ok && "commentsChars" in found.value).toBe(false);
  });

  it.each([19, 1001, 150, "300", 300.5])("refuses a token whose comments_chars is %j as unreadable", async (c) => {
    const forged = Buffer.from(
      JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", i: "comments", c, k: "calibre_find_books" }),
    ).toString("base64url");
    expect(await find({ cursor: forged, include: undefined })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });

  it("refuses a token with comments_chars and no comments in its include as unreadable", async () => {
    const forged = Buffer.from(
      JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", i: "rating", c: 300, k: "calibre_find_books" }),
    ).toString("base64url");
    expect(await find({ cursor: forged, include: undefined })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});

describe("findBooks: comments_chars at the edges of the Cursor", () => {
  it("continues a search that was asked for the default by name", async () => {
    const cursor = await cursorOf({ commentsChars: 150 });
    expect(await find({ cursor, include: undefined })).toMatchObject({ ok: true, value: { offset: 2 } });
  });

  it("ignores another comments_chars beside a Cursor for limit 0", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    expect(await find({ cursor, commentsChars: 400, limit: 0, include: undefined })).toMatchObject({ ok: true });
  });

  it("shows no length for a count, even from a Cursor that carries one", async () => {
    const cursor = await cursorOf({ commentsChars: 300 });
    const found = await find({ cursor, limit: 0, include: undefined });
    expect(found.ok && "commentsChars" in found.value).toBe(false);
  });

  it("refuses a token with comments_chars and no include as unreadable", async () => {
    const forged = Buffer.from(
      JSON.stringify({ l: "My_Books", q: "", o: 2, s: "title", c: 300, k: "calibre_find_books" }),
    ).toString("base64url");
    expect(await find({ cursor: forged, include: undefined })).toEqual({
      ok: false,
      error: { code: "invalid_cursor", reason: "unreadable" },
    });
  });
});
