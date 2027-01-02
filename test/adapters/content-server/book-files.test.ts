// The Book files capability of the Content Server adapter against the replay server (ADR-0015, ADR-0046).
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { replay, settings } from "./replay-adapter.js";

const EPUB_3 = { libraryId: "test-library", bookId: 3, format: "EPUB" };
/** A download limited only by its stall and its retries (#959). */
const NO_END = { endsAt: undefined };

describe("formatFile", () => {
  // Hand-made bodies, an ADR-0015 exception while /get/EPUB/3/test-library is on PENDING_RECORDINGS
  // (test/fakes/record-targets.ts).
  it("downloads the Format's bytes unchanged from /get/<FORMAT>/<id>/<library>", async () => {
    const body = "%PDF-1.4\nМаяк ﬁnal\n";
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).formatFile(
      { libraryId: "My Books", bookId: 3, format: "pdf" },
      NO_END,
    );
    expect(result).toEqual({ ok: true, value: new Uint8Array(Buffer.from(body)) });
    expect(server.requests.map((r) => r.target)).toEqual(["/get/PDF/3/My%20Books"]);
  });

  // the recorded answers of a copy of the Test library that lacks the file of Book 8's EPUB (#960)
  it("calls the 404 of a Format whose file is gone format_file_missing", async () => {
    const server = await replay({ writeServer: "missing-file" });
    const result = await createContentServer(settings(server.url)).formatFile({ ...EPUB_3, bookId: 8 }, NO_END);
    expect(result).toEqual({
      ok: false,
      error: { code: "format_file_missing", retryable: false, url: server.url, bookId: 8, format: "EPUB" },
    });
    expect(server.requests).toHaveLength(1);
  });

  // Calibre answers the same text for a Format it does not list, so the adapter cannot tell the two apart
  it("calls a 404 for a Format the Book does not list format_file_missing too", async () => {
    const server = await replay({ writeServer: "missing-file" });
    const result = await createContentServer(settings(server.url)).formatFile({ ...EPUB_3, format: "pdf" }, NO_END);
    expect(result).toMatchObject({ ok: false, error: { code: "format_file_missing", format: "pdf" } });
  });

  it("calls the 404 of a Book that is gone a bad response", async () => {
    const server = await replay({ writeServer: "missing-file" });
    const result = await createContentServer(settings(server.url)).formatFile({ ...EPUB_3, bookId: 999 }, NO_END);
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 404 },
    });
  });

  it.each([
    [404, "No epub format for the book 3\n", "format_file_missing"],
    [403, "No epub format for the book 3", "bad_response"],
  ])("reads status %i with body %j as %s: only a 404 says the file is gone", async (status, body, code) => {
    const server = await replay({ intercept: () => ({ status, body }) });
    const result = await createContentServer(settings(server.url)).formatFile(EPUB_3, NO_END);
    expect(result).toMatchObject({ ok: false, error: { code } });
  });

  it("calls a 404 with any other text a bad response", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "Not Found" }) });
    const result = await createContentServer(settings(server.url)).formatFile(EPUB_3, NO_END);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });

  it("retries a 5xx like every other GET", async () => {
    const server = await replay({
      intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : { body: "EPUB bytes" }),
    });
    const result = await createContentServer(settings(server.url)).formatFile(EPUB_3, NO_END);
    expect(result).toEqual({ ok: true, value: new Uint8Array(Buffer.from("EPUB bytes")) });
  });
});

describe("dataFiles (#183)", () => {
  it("fails as login_required, not as a Book without Data files, where Calibre wants a login and none is set", async () => {
    const server = await replay({ login: { scheme: "digest", username: "reader", password: "pw" } });
    const result = await createContentServer(settings(server.url)).dataFiles("test-library", 12);
    expect(result).toEqual({ ok: false, error: { code: "login_required", retryable: false, url: server.url } });
  });
});

describe("coverThumbnail (#24)", () => {
  it("asks /get/thumb/<id>/<library> for a 268x356 thumbnail", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).coverThumbnail("test-library", 8);
    expect(result.ok && result.value?.bytes.length).toBe(37_688);
    expect(server.requests.map((r) => r.target)).toEqual(["/get/thumb/8/test-library?sz=268x356"]);
  });

  it("asks /get/thumb/<id>/<library> for a 600x800 image when the large one is wanted (#474)", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).coverThumbnail("test-library", 8, "large");
    expect(result.ok && result.value?.mimeType).toBe("image/jpeg");
    expect(server.requests.map((r) => r.target)).toEqual(["/get/thumb/8/test-library?sz=600x800"]);
  });

  it("sends the login with the cover request of a remote Library", async () => {
    const server = await replay({ login: { scheme: "basic", username: "reader", password: "pw" } });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    const result = await adapter.coverThumbnail("test-library", 9);
    expect(result.ok && result.value?.mimeType).toBe("image/jpeg");
    const authenticated = server.requests.filter((r) => r.target.startsWith("/get/thumb/") && r.authorization);
    expect(authenticated.map((r) => r.authorization?.split(" ")[0])).toEqual(["Basic"]);
  });

  // Hand-made answer: no recording of a Book without a cover yet (ADR-0015 exception).
  it("answers no cover, not a failure, when Calibre has none (404)", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "No cover" }) });
    expect(await createContentServer(settings(server.url)).coverThumbnail("test-library", 3)).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it("fails as unreachable, not a throw, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).coverThumbnail("test-library", 8);
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });

  it("calls any other status a bad response", async () => {
    const server = await replay({ intercept: () => ({ status: 403, body: "Forbidden" }) });
    expect(await createContentServer(settings(server.url)).coverThumbnail("test-library", 3)).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 403 },
    });
  });
});

describe("cover (#493)", () => {
  it("asks /get/cover/<id>/<library> for the whole file", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).cover("test-library", 21);
    expect(server.requests.map((r) => r.target)).toEqual(["/get/cover/21/test-library"]);
  });

  it("fails as unreachable, not a throw, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).cover("test-library", 21);
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });

  // Hand-made answers (ADR-0015 exception): Calibre stores a cover as a JPEG, and generates one for a Book without.
  it("fails as a bad response for a Book the Library does not have, never as no cover", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "No book with id 99" }) });
    expect(await createContentServer(settings(server.url)).cover("test-library", 99)).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 404 },
    });
  });
});

// Added after the #581 mutation run.
describe("coverThumbnail and formatFile, beyond the recordings", () => {
  // Hand-made answer (ADR-0015 exception): every recorded thumbnail is a JPEG.
  it("gives the cover's media type as Calibre sends it", async () => {
    const server = await replay({ intercept: () => ({ body: "PNG bytes", headers: { "content-type": "image/png" } }) });
    const result = await createContentServer(settings(server.url)).coverThumbnail("test-library", 8);
    expect(result.ok && result.value?.mimeType).toBe("image/png");
  });

  it("fails a Format download as unreachable, not a throw, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).formatFile(EPUB_3, NO_END);
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });
});

describe("formatRange (#712)", () => {
  const pdf10 = { libraryId: "test-library", bookId: 10, format: "PDF" };
  const first4 = { start: 0, length: 4 };

  it("asks /get/<FORMAT>/<id>/<library> for the range in one Range request", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).formatRange(
      { ...pdf10, format: "pdf" },
      { start: 0, length: 1024 },
    );
    expect(server.requests.map((r) => [r.target, r.range])).toEqual([["/get/PDF/10/test-library", "bytes=0-1023"]]);
  });

  it("sends the login with the range request of a remote Library", async () => {
    const server = await replay({ login: { scheme: "digest", username: "reader", password: "pw" } });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    const result = await adapter.formatRange(pdf10, { start: 0, length: 1024 });
    expect(result.ok && result.value.totalSize).toBe(1_979_583);
  });

  // Hand-made answers (ADR-0015 exception): Calibre 9.20 always honours the Range (#712), so no
  // recording shows a server that ignores it.
  it("refuses a 200 with the whole file, sent where the Range was ignored, as a bad response", async () => {
    const server = await replay({ intercept: () => ({ body: "%PDF-1.4 the whole file", headers: { etag: '"v1"' } }) });
    const result = await createContentServer(settings(server.url)).formatRange(pdf10, first4);
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 200 },
    });
  });

  it("refuses a 206 of another range than the one asked for as a bad response", async () => {
    const headers = { etag: '"v1"', "content-range": "bytes 4-7/100" };
    const server = await replay({ intercept: () => ({ status: 206, body: "1.4\n", headers }) });
    const result = await createContentServer(settings(server.url)).formatRange(pdf10, first4);
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 206 },
    });
  });

  it("refuses a 206 without an ETag as a bad response: the file would have no version", async () => {
    const headers = { "content-range": "bytes 0-3/100" };
    const server = await replay({ intercept: () => ({ status: 206, body: "%PDF", headers }) });
    const result = await createContentServer(settings(server.url)).formatRange(pdf10, first4);
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 206 },
    });
  });

  it("calls the recorded 404 of a range of a file that is gone format_file_missing (#960)", async () => {
    const server = await replay({ writeServer: "missing-file" });
    const epub8 = { libraryId: "test-library", bookId: 8, format: "EPUB" };
    const result = await createContentServer(settings(server.url)).formatRange(epub8, { start: 0, length: 1024 });
    expect(result).toEqual({
      ok: false,
      error: { code: "format_file_missing", retryable: false, url: server.url, bookId: 8, format: "EPUB" },
    });
  });

  it("calls a range 404 for a Book that is gone a bad response", async () => {
    const server = await replay({
      intercept: () => ({ status: 404, body: "No book with id: 10 in library: test-library" }),
    });
    const result = await createContentServer(settings(server.url)).formatRange(pdf10, first4);
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 404 },
    });
  });
});

// Added after the #712 mutation run and review: answers no recording shows (ADR-0015 exception), each
// refused, so a Reader never gets bytes from another place, more bytes than it asked for, or no size.
const BOOK_10_PDF = { libraryId: "test-library", bookId: 10, format: "PDF" };

/** The adapter's answer to a range of 4 bytes from 0, Calibre answering with `status`, `body` and `headers`. */
async function first4Answered(status: number, body: string, headers: Record<string, string>) {
  const server = await replay({ intercept: () => ({ status, body, headers }) });
  const result = await createContentServer(settings(server.url)).formatRange(BOOK_10_PDF, { start: 0, length: 4 });
  return { result, url: server.url };
}

const badResponse = (url: string, status: number) => ({
  ok: false,
  error: { code: "bad_response", retryable: false, url, status },
});

describe("formatRange, beyond the recordings", () => {
  it("refuses a 416 that does not say the file's size", async () => {
    const { result, url } = await first4Answered(416, "", {});
    expect(result).toEqual(badResponse(url, 416));
  });

  it("refuses a 200 even when it names a range and a version", async () => {
    const { result, url } = await first4Answered(200, "%PDF", { etag: '"v1"', "content-range": "bytes 0-3/100" });
    expect(result).toEqual(badResponse(url, 200));
  });

  it("refuses a 206 whose body is shorter than the range it names", async () => {
    const { result, url } = await first4Answered(206, "%P", { etag: '"v1"', "content-range": "bytes 0-3/100" });
    expect(result).toEqual(badResponse(url, 206));
  });

  it("refuses a 206 with more bytes than were asked for", async () => {
    const { result, url } = await first4Answered(206, "%PDF-1", { etag: '"v1"', "content-range": "bytes 0-5/100" });
    expect(result).toEqual(badResponse(url, 206));
  });

  it("refuses a 206 whose range ends past the size it names", async () => {
    const { result, url } = await first4Answered(206, "%PDF", { etag: '"v1"', "content-range": "bytes 0-3/2" });
    expect(result).toEqual(badResponse(url, 206));
  });

  it("accepts a range of one byte, the smallest that gives the size and the version", async () => {
    const headers = { etag: '"v1"', "content-range": "bytes 0-0/100" };
    const server = await replay({ intercept: () => ({ status: 206, body: "%", headers }) });
    const result = await createContentServer(settings(server.url)).formatRange(BOOK_10_PDF, { start: 0, length: 1 });
    expect(result).toEqual({ ok: true, value: { bytes: new Uint8Array([0x25]), totalSize: 100, version: '"v1"' } });
  });

  it("refuses a 206 of no bytes, whose range ends before it starts", async () => {
    const headers = { etag: '"v1"', "content-range": "bytes 3-2/100" };
    const server = await replay({ intercept: () => ({ status: 206, body: "", headers }) });
    const result = await createContentServer(settings(server.url)).formatRange(BOOK_10_PDF, { start: 3, length: 4 });
    expect(result).toEqual(badResponse(server.url, 206));
  });

  it("refuses a 206 whose last byte is numbered as the size it names: bytes count from 0", async () => {
    const { result, url } = await first4Answered(206, "%PDF", { etag: '"v1"', "content-range": "bytes 0-3/3" });
    expect(result).toEqual(badResponse(url, 206));
  });
});
