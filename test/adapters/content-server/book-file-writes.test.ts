// The file steps of a Book merge over HTTP beyond the contract (#489): what addFormat, addDataFile and a
// cover send, the 413s of the small-body-limit server's recordings, a Calibre without the Data file
// routes (a hand-made empty 404, as such a Calibre's router answers), and answers the adapter cannot read.
import { afterEach, describe, expect, it } from "vitest";
import { createContentServerPorts } from "../../../src/adapters/content-server/content-server-writes.js";
import { PROBE_EPUB } from "../../fakes/record-targets.js";
import { COVER_PNG, ERRATA_COPY } from "../../fakes/record-targets/book-file-writes.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function portsOver(options: ReplayOptions = {}) {
  const replay = await startReplayServer(options);
  started.push(replay);
  const settings = {
    serverUrl: replay.url,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
  };
  return { replay, ...createContentServerPorts(settings) };
}

/** Answers every request with `status` and `body`. */
const answering = (status: number, body = ""): ReplayOptions => ({ intercept: () => ({ status, body }) });

const sentJson = (replay: ReplayServer): unknown[] =>
  replay.requests.map((r) => ({
    method: r.method,
    target: r.target,
    json: JSON.parse(new TextDecoder().decode(r.body)) as unknown,
  }));

const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");

const epubTo = (bookId: number) => ({ libraryId: "test-library", bookId, format: "EPUB", bytes: PROBE_EPUB });
const errataTo = (bookId: number) => ({ libraryId: "test-library", bookId, name: "errata.txt", bytes: ERRATA_COPY });

const TOO_LARGE = {
  ok: false,
  error: {
    code: "upload_too_large",
    reason: "The entity sent with the request exceeds the maximum allowed bytes (1048).",
  },
};

describe("addFormat over HTTP", () => {
  it("sends one set-fields POST with the file as a base64 data URL under added_formats", async () => {
    const { replay, writes } = await portsOver();
    await writes.addFormat(epubTo(10));
    expect(sentJson(replay)).toEqual([
      {
        method: "POST",
        target: "/cdb/set-fields/10/test-library",
        json: {
          changes: {
            added_formats: [{ ext: "epub", data_url: `data:application/octet-stream;base64,${base64(PROBE_EPUB)}` }],
          },
          loaded_book_ids: [10],
        },
      },
    ]);
  });

  it("answers with each Format of the Book and the size Calibre stored", async () => {
    const { writes } = await portsOver();
    expect(await writes.addFormat(epubTo(10))).toEqual({
      ok: true,
      value: [
        { format: "PDF", size: 1_972_769 },
        { format: "EPUB", size: 5583 },
      ],
    });
  });

  it("is upload_too_large with Calibre's limit when the body is over it", async () => {
    const { writes } = await portsOver();
    expect(await writes.addFormat(epubTo(9))).toMatchObject(TOO_LARGE);
  });

  it.each([
    ["not JSON", 200, "<html>"],
    ["without the Book", 200, '{"4": {"formats": [], "format_sizes": {}}}'],
    ["without the sizes", 200, '{"10": {"formats": ["EPUB"]}}'],
    ["a size that is no number", 200, '{"10": {"formats": ["EPUB"], "format_sizes": {"EPUB": "5583"}}}'],
    ["a 400 Calibre sends for a file without an extension", 400, "Format has no extension"],
  ])("is bad_response for an answer that is %s", async (_, status, body) => {
    const { writes } = await portsOver(answering(status, body));
    expect(await writes.addFormat(epubTo(10))).toMatchObject({ ok: false, error: { code: "bad_response", status } });
  });
});

describe("addDataFile over HTTP", () => {
  it("sends one POST of the file's name and a base64 data URL", async () => {
    const { replay, writes } = await portsOver();
    await writes.addDataFile(errataTo(21));
    expect(sentJson(replay)).toEqual([
      {
        method: "POST",
        target: "/data-files/upload/21/test-library",
        json: [{ name: "errata.txt", data_url: `data:application/octet-stream;base64,${base64(ERRATA_COPY)}` }],
      },
    ]);
  });

  it("is upload_too_large with Calibre's limit when the body is over it", async () => {
    const { writes } = await portsOver();
    const call = { libraryId: "test-library", bookId: 9, name: "write-probe.epub", bytes: PROBE_EPUB };
    expect(await writes.addDataFile(call)).toMatchObject(TOO_LARGE);
  });

  it("is server_error with Calibre's message when Calibre could not add the file", async () => {
    const body = JSON.stringify({ error: "Permission denied", data_files: {} });
    const { writes } = await portsOver(answering(200, body));
    expect(await writes.addDataFile(errataTo(21))).toMatchObject({
      ok: false,
      error: { code: "server_error", retryable: false, status: 200, reason: "Permission denied" },
    });
  });

  it("is calibre_too_old for a Calibre without the route, whose router answers an empty 404", async () => {
    const { writes } = await portsOver(answering(404));
    expect(await writes.addDataFile(errataTo(21))).toMatchObject({
      ok: false,
      error: { code: "calibre_too_old", needed: "9.18" },
    });
  });

  it("is bad_response for the 404 of a Book Calibre does not have", async () => {
    const { writes } = await portsOver(answering(404, "No book with id: 99 in library: test-library"));
    expect(await writes.addDataFile(errataTo(99))).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 404 },
    });
  });

  it.each([
    ["not JSON", "<html>"],
    ["without the Data files", '{"error": ""}'],
    ["without the error", '{"data_files": {}}'],
  ])("is bad_response for an answer that is %s", async (_, body) => {
    const { writes } = await portsOver(answering(200, body));
    expect(await writes.addDataFile(errataTo(21))).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 200 },
    });
  });
});

describe("dataFile over HTTP", () => {
  it("names the file by its path in the Book's folder, as one path segment", async () => {
    const { replay, server } = await portsOver(answering(200, "x"));
    await server.dataFile("test-library", 12, "merge conflict/errata.txt");
    expect(replay.requests.map((r) => r.target)).toEqual([
      "/data-files/get/12/data%2Fmerge%20conflict%2Ferrata.txt/test-library",
    ]);
  });

  it("is calibre_too_old for a Calibre without the route, whose router answers an empty 404", async () => {
    const { server } = await portsOver(answering(404));
    expect(await server.dataFile("test-library", 12, "errata.txt")).toMatchObject({
      ok: false,
      error: { code: "calibre_too_old", needed: "9.18" },
    });
  });
});

describe("a cover set through set-fields", () => {
  it("is sent as set-fields' cover Field, a base64 data URL of its media type, beside the changes", async () => {
    const { replay, writes } = await portsOver();
    await writes.setFields({
      libraryId: "test-library",
      bookId: 9,
      changes: {},
      cover: { bytes: COVER_PNG, mimeType: "image/png" },
    });
    expect(sentJson(replay)).toEqual([
      {
        method: "POST",
        target: "/cdb/set-fields/9/test-library",
        json: { changes: { cover: `data:image/png;base64,${base64(COVER_PNG)}` }, loaded_book_ids: [9] },
      },
    ]);
  });

  it("is bad_response for Calibre's 400 to a cover that is neither JPEG nor PNG", async () => {
    const { writes } = await portsOver(answering(400, "Cover data must be either JPEG or PNG"));
    const cover = { bytes: new TextEncoder().encode("not an image"), mimeType: "image/jpeg" };
    expect(await writes.setFields({ libraryId: "test-library", bookId: 8, changes: {}, cover })).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 400 },
    });
  });
});

// #489 mutation survivors: what each failure carries, and the answers only a 200 can hold
describe("the file steps' failures in full", () => {
  it("is a bad_response that is not retryable for an answer it cannot read", async () => {
    const { replay, writes } = await portsOver(answering(200, "<html>"));
    expect(await writes.addFormat(epubTo(10))).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: replay.url, status: 200 },
    });
  });

  it("is a calibre_too_old that is not retryable, and a 404 with a text a bad_response that is not", async () => {
    const empty = await portsOver(answering(404));
    const named = await portsOver(answering(404, "No book with id: 99 in library: test-library"));
    expect([
      await empty.writes.addDataFile(errataTo(21)),
      await named.server.dataFile("test-library", 99, "x"),
    ]).toEqual([
      { ok: false, error: { code: "calibre_too_old", retryable: false, url: empty.replay.url, needed: "9.18" } },
      { ok: false, error: { code: "bad_response", retryable: false, url: named.replay.url, status: 404 } },
    ]);
  });

  it("is bad_response for an added Format whose size is missing", async () => {
    const body = '{"10": {"formats": ["EPUB", "PDF"], "format_sizes": {"EPUB": 5583}}}';
    const { writes } = await portsOver(answering(200, body));
    expect(await writes.addFormat(epubTo(10))).toMatchObject({ ok: false, error: { code: "bad_response" } });
  });

  it.each([201, 400])("is bad_response for a %s carrying a readable added Format", async (status) => {
    const body = '{"10": {"formats": ["EPUB"], "format_sizes": {"EPUB": 5583}}}';
    const { writes } = await portsOver(answering(status, body));
    expect(await writes.addFormat(epubTo(10))).toMatchObject({ ok: false, error: { code: "bad_response", status } });
  });

  it.each([201, 400])("is bad_response for a %s carrying a readable upload answer", async (status) => {
    const body = '{"error": "", "data_files": {"data/errata.txt": {"size": 39, "mtime_ns": 1}}}';
    const { writes } = await portsOver(answering(status, body));
    expect(await writes.addDataFile(errataTo(21))).toMatchObject({
      ok: false,
      error: { code: "bad_response", status },
    });
  });

  it("is bad_response for a Data file read Calibre answers with another status", async () => {
    const { replay, server } = await portsOver(answering(400, "x"));
    expect(await server.dataFile("test-library", 12, "errata.txt")).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: replay.url, status: 400 },
    });
  });

  it("passes on a transport failure of a Data file read", async () => {
    const { server } = await portsOver(answering(401));
    expect(await server.dataFile("test-library", 12, "errata.txt")).toMatchObject({
      ok: false,
      error: { code: "login_required" },
    });
  });
});
