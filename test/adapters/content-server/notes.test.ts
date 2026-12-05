// The Notes through the ContentServer adapter (#181): what is sent for a search and for one item's
// Note, and how every answer shape is read. The recorded answers are in the contract suite; the replies
// here are hand-made from `cmd_notes.py` and `srv/content.py` (Calibre v9.20.0) for shapes no recording has.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import type { ContentServer } from "../../../src/app/ports/content-server.js";
import type { JsonValue } from "../../../src/domain/kernel/json.js";
import { startReplayServer, type Canned, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

/** The adapter over a Content Server that answers every request with `canned`. */
async function serverAnswering(canned: Canned): Promise<{ server: ContentServer; replay: ReplayServer }> {
  const replay = await startReplayServer({ intercept: () => canned });
  started.push(replay);
  const server = createContentServer({
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 0,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  });
  return { server, replay };
}

const sentOf = (replay: ReplayServer) =>
  replay.requests.map((r) => [r.method, r.target, new TextDecoder().decode(r.body)]);

/** Searches the Notes of a Content Server whose `search` answers `hits`. */
async function search(query: string, hits: JsonValue) {
  const { server, replay } = await serverAnswering({ body: JSON.stringify({ result: [true, hits] }) });
  return { result: await server.notes("My Books", query), sent: sentOf(replay) };
}

/** One item's Note from a Content Server that answers `html` for it. */
async function noteOf(html: string) {
  const { server } = await serverAnswering({ body: JSON.stringify({ item_id: 9, html }) });
  const result = await server.note("My Books", { category: "authors", item: "Jane Austen" });
  return result.ok && result.value.found === "note" ? result.value.note.text : result;
}

describe("the Note search", () => {
  it("sends `search` with the query and no Category", async () => {
    const { sent } = await search("rust intro", []);
    expect(sent).toEqual([["POST", "/cdb/cmd/notes/0?library_id=My%20Books", '["search","rust intro",null]']]);
  });

  it("keeps an excerpt that starts inside the Note, and one of a Note whose first line is not the item", async () => {
    const { result } = await search("rust", [
      ["tags", "Rust", "…a good intro to Rust ownership…"],
      ["authors", "Steve Klabnik", "The Rust Book\nco-author"],
    ]);
    expect(result).toEqual({
      ok: true,
      value: [
        { category: "tags", item: "Rust", text: "…a good intro to Rust ownership…", excerpt: true },
        { category: "authors", item: "Steve Klabnik", text: "The Rust Book\nco-author", excerpt: true },
      ],
    });
  });

  it.each<[string, JsonValue]>([
    ["a value that is not a list", { a: 1 }],
    ["a hit of two parts", [["authors", "Jane Austen"]]],
    ["a hit whose text is not a string", [["authors", "Jane Austen", 3]]],
  ])("reads %s as bad_response", async (_name, hits) => {
    const { result } = await search("regency", hits);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });
});

describe("one item's Note", () => {
  it("asks for the Category and item by path, each encoded", async () => {
    const { server, replay } = await serverAnswering({ body: JSON.stringify({ item_id: 1, html: "" }) });
    await server.note("My Books", { category: "#shelf", item: "Fiction/Classic & more" });
    expect(sentOf(replay)).toEqual([
      ["GET", "/get-note-from-item-val/%23shelf/Fiction%2FClassic%20%26%20more/My%20Books", ""],
    ]);
  });

  it("reads Calibre's 404 for a Category without Notes as an answer", async () => {
    const { server } = await serverAnswering({ status: 404, body: "The field 'rating' does not support notes" });
    expect(await server.note("My Books", { category: "rating", item: "5" })).toEqual({
      ok: true,
      value: { found: "no_notes_in_category" },
    });
  });

  it("reads any other 404 as bad_response", async () => {
    const { server } = await serverAnswering({ status: 404, body: "Library My Books not found" });
    expect(await server.note("My Books", { category: "authors", item: "Jane Austen" })).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 404 },
    });
  });

  it("reads an answer without html as bad_response", async () => {
    const { server } = await serverAnswering({ body: JSON.stringify({ item_id: 9 }) });
    expect(await server.note("My Books", { category: "authors", item: "Jane Austen" })).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 200 },
    });
  });

  it("puts each paragraph, line break and list item on its own line, entities decoded", async () => {
    const html =
      "<html><head><title>x</title></head><body><h1>Rust</h1><p>A good intro &amp; more<br>by Klabnik</p>" +
      "<ul><li>ownership</li><li>borrowing</li></ul><div>Ends   here.</div></body></html>";
    expect(await noteOf(html)).toBe("Rust\nA good intro & more\nby Klabnik\nownership\nborrowing\nEnds here.");
  });

  it("leaves out scripts and styles, and keeps inline markup's text in place", async () => {
    const html = "<style>p{color:red}</style><p>Read <i>Emma</i> first<script>alert(1)</script>.</p>";
    expect(await noteOf(html)).toBe("Read Emma first.");
  });
});

describe("Note answers no recording has (#181 survivors)", () => {
  it.each<[string, JsonValue]>([
    ["a hit that is a string", ["abc"]],
    ["a hit that is a number", [5]],
    ["a hit of four parts", [["authors", "Jane Austen", "text", "more"]]],
    ["a hit whose Category is not a string", [[1, "Jane Austen", "text"]]],
    ["a hit whose item is not a string", [["authors", 2, "text"]]],
  ])("reads %s as bad_response, not retryable", async (_name, hits) => {
    const { result } = await search("regency", hits);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", retryable: false, status: 200 } });
  });

  it("reads Calibre's 404 for an unknown item with a trailing newline as no such item", async () => {
    const { server } = await serverAnswering({ status: 404, body: "Item 'authors':'Nobody' not found\n" });
    expect(await server.note("My Books", { category: "authors", item: "Nobody" })).toEqual({
      ok: true,
      value: { found: "no_item" },
    });
  });

  it("reads Calibre's 404 for a Category without Notes with a trailing newline as such", async () => {
    const { server } = await serverAnswering({ status: 404, body: "The field 'rating' does not support notes\n" });
    expect(await server.note("My Books", { category: "rating", item: "5" })).toEqual({
      ok: true,
      value: { found: "no_notes_in_category" },
    });
  });

  it.each<[string, Canned]>([
    ["another status with a Note's shape", { status: 410, body: JSON.stringify({ item_id: 9, html: "<p>x</p>" }) }],
    ["a body that is not JSON", { body: "<html>not json</html>" }],
    ["html that is not a string", { body: JSON.stringify({ item_id: 9, html: 5 }) }],
    ["any other 404, not retryable", { status: 404, body: "Library My Books not found" }],
  ])("reads %s as bad_response", async (_name, canned) => {
    const { server } = await serverAnswering(canned);
    expect(await server.note("My Books", { category: "authors", item: "Jane Austen" })).toMatchObject({
      ok: false,
      error: { code: "bad_response", retryable: false },
    });
  });
});
