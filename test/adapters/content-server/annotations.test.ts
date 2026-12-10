// The `annotations` command through the ContentServer adapter (#180): the arguments sent for each kind
// of search, and how every answer shape is read. The recorded answers are in the contract suite; the
// replies here are hand-made from `cmd_annotations.py` (Calibre v9.20.0) for the shapes no recording has.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { AnnotationSearch } from "../../../src/domain/annotations/annotation.js";
import type { JsonValue } from "../../../src/domain/kernel/json.js";
import { startReplayServer, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** Asks the adapter for `search` from a Content Server that answers `reply` as JSON. */
async function ask(search: AnnotationSearch, reply: JsonValue = { result: [true, [[], {}]] }) {
  const replay = await startReplayServer({ intercept: () => ({ body: JSON.stringify(reply) }) });
  started.push(replay);
  const server = createContentServer({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  const result = await server.annotations("My Books", search);
  const sent = replay.requests.map((r) => [r.target, new TextDecoder().decode(r.body)]);
  return { result, sent };
}

/** One row as Calibre 9.20 sends it, with `annotation` and the row's own fields overridable. */
const row = (annotation: JsonValue, fields: Record<string, JsonValue> = {}): JsonValue => ({
  id: 7,
  book_id: 8,
  format: "EPUB",
  user_type: "local",
  user: "viewer",
  annotation,
  ...fields,
});

const HIGHLIGHT = { type: "highlight", highlighted_text: "IT is a truth", timestamp: "2026-12-05T09:58:34.803Z" };

/** Calibre's answer holding these rows, Book 8 titled. */
const answer = (...rows: JsonValue[]): JsonValue => ({ result: [true, [rows, { "8": "Pride and Prejudice" }]] });

describe("the annotations request", () => {
  it("lists one Book's Annotations of one type with `get`", async () => {
    const { sent } = await ask({ bookId: 8, type: "bookmark" });
    expect(sent).toEqual([["/cdb/cmd/annotations/1?library_id=My%20Books", '["get","id:8","bookmark",null,null]']]);
  });

  it("searches every Book of both types with `search`, stemming on", async () => {
    const { sent } = await ask({ query: "irony" });
    expect(sent).toEqual([
      ["/cdb/cmd/annotations/1?library_id=My%20Books", '["search",null,null,null,null,"irony",true]'],
    ]);
  });
});

describe("an older Calibre", () => {
  // #291 addendum, example 2: Calibre 9.17 has no `annotations` module, whatever the login may do.
  it("is calibre_too_old naming 9.18 when Calibre has no annotations command", async () => {
    const replay = await startReplayServer({
      intercept: () => ({ status: 404, body: "No module named: annotations" }),
    });
    started.push(replay);
    const server = createContentServer({
      serverUrl: replay.url,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      retryBaseDelayMs: 1,
      totalDeadlineMs: 5000,
    });
    expect(await server.annotations("My Books", { bookId: 8 })).toMatchObject({
      ok: false,
      error: { code: "calibre_too_old", retryable: false, needed: "9.18" },
    });
  });
});

describe("the annotations answer", () => {
  it("is a server_error with Calibre's reason when it refuses a `get`", async () => {
    const { result } = await ask({ bookId: 8 }, { result: [false, "No book with id: 8"] });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "server_error", retryable: false, status: 200, reason: "No book with id: 8" },
    });
  });

  it("keeps a removed Annotation as Calibre's skeleton, for the domain to drop", async () => {
    const { result } = await ask({ bookId: 8 }, answer(row({ removed: true, type: "highlight" })));
    expect(result).toEqual({ ok: true, value: [{ id: 7, bookId: 8, removed: true }] });
  });

  it("skips a reader Calibre does not have, not showing it as the desktop viewer", async () => {
    const { result } = await ask({ bookId: 8 }, answer(row(HIGHLIGHT, { id: 3, user_type: "kobo" }), row(HIGHLIGHT)));
    expect(result).toMatchObject({ ok: true, value: [{ id: 7, madeBy: { reader: "desktop" } }] });
  });

  it("skips a type the viewers do not make, keeping the rest", async () => {
    const { result } = await ask({ bookId: 8 }, answer(row({ type: "drawing", timestamp: "t" }), row(HIGHLIGHT)));
    expect(result.ok && result.value.map((a) => a.id)).toEqual([7]);
  });

  it("reads a highlight without notes or chapter as no note and no chapter, an empty note as none", async () => {
    const { result } = await ask(
      { bookId: 8 },
      answer(row(HIGHLIGHT), row({ ...HIGHLIGHT, notes: "" }, { id: 9, format: "epub", user_type: "web", user: "*" })),
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          id: 7,
          bookId: 8,
          bookTitle: "Pride and Prejudice",
          format: "EPUB",
          type: "highlight",
          text: "IT is a truth",
          note: null,
          chapter: [],
          timestamp: "2026-12-05T09:58:34.803Z",
          madeBy: { reader: "desktop" },
        },
        expect.objectContaining({ id: 9, format: "EPUB", note: null, madeBy: { reader: "web", user: "*" } }),
      ],
    });
  });

  it("reads a highlight without highlighted text as empty text, and a Book without a title by its id", async () => {
    const { result } = await ask(
      { bookId: 3 },
      { result: [true, [[row({ type: "highlight", timestamp: "t" }, { book_id: 3 })], {}]] },
    );
    expect(result).toMatchObject({ ok: true, value: [{ bookId: 3, bookTitle: "Book 3", text: "" }] });
  });

  it.each<[string, JsonValue]>([
    ["a value that is not a list", { result: [true, { rows: [] }] }],
    ["rows that are not a list", { result: [true, [{}, {}]] }],
    ["titles that are not an object", { result: [true, [[], []]] }],
    ["titles that are null", { result: [true, [[], null]] }],
    ["titles that are a string", { result: [true, [[], "Pride and Prejudice"]] }],
    ["a row that is not an object", answer("row")],
    ["an annotation that is not an object", answer(row("highlight"))],
    ["an id that is not an integer", answer(row(HIGHLIGHT, { id: 7.5 }))],
    ["a book_id that is a string", answer(row(HIGHLIGHT, { book_id: "8" }))],
    ["a format that is not a string", answer(row(HIGHLIGHT, { format: 1 }))],
    ["a user type that is not a string", answer(row(HIGHLIGHT, { user_type: null }))],
    ["a user that is not a string", answer(row(HIGHLIGHT, { user: 0 }))],
    ["a highlight without a timestamp", answer(row({ type: "highlight" }))],
    ["a bookmark without a title", answer(row({ type: "bookmark", timestamp: "t" }))],
    ["highlighted text that is not a string", answer(row({ ...HIGHLIGHT, highlighted_text: 1 }))],
    ["notes that are not a string", answer(row({ ...HIGHLIGHT, notes: ["a"] }))],
    ["a chapter path that is not a list", answer(row({ ...HIGHLIGHT, toc_family_titles: "Chapter I." }))],
    ["a chapter path holding a number", answer(row({ ...HIGHLIGHT, toc_family_titles: ["Chapter I.", 2] }))],
  ])("is a bad_response for %s", async (_title, reply) => {
    const { result } = await ask({ bookId: 8 }, reply);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 200 } });
  });
});

describe("the annotations answer, shapes no list or record", () => {
  it.each<[string, JsonValue]>([
    ["a value that is an object keyed like a list", { result: [true, { "0": [], "1": {} }] }],
    ["a row that is null", answer(null)],
    ["an annotation that is null", answer(row(null))],
  ])("is a bad_response for %s", async (_title, reply) => {
    const { result } = await ask({ bookId: 8 }, reply);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 200 } });
  });
});
