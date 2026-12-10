// The Book files capability of the Content Server adapter against the replay server (ADR-0015, ADR-0046).
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { replay, settings } from "./replay-adapter.js";

describe("formatFile", () => {
  // Hand-made bodies, an ADR-0015 exception while /get/EPUB/3/test-library is on PENDING_RECORDINGS
  // (test/fakes/record-targets.ts).
  it("downloads the Format's bytes unchanged from /get/<FORMAT>/<id>/<library>", async () => {
    const body = "%PDF-1.4\nМаяк ﬁnal\n";
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).formatFile("My Books", 3, "pdf");
    expect(result).toEqual({ ok: true, value: new Uint8Array(Buffer.from(body)) });
    expect(server.requests.map((r) => r.target)).toEqual(["/get/PDF/3/My%20Books"]);
  });

  it("calls a 404 (no such Format) a bad response", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "No book format PDF for id 3" }) });
    const result = await createContentServer(settings(server.url)).formatFile("test-library", 3, "PDF");
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 404 },
    });
  });

  it("retries a 5xx like every other GET", async () => {
    const server = await replay({
      intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : { body: "EPUB bytes" }),
    });
    const result = await createContentServer(settings(server.url)).formatFile("test-library", 3, "EPUB");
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
    const result = await createContentServer(settings(url, { maxRetries: 0 })).formatFile("test-library", 3, "EPUB");
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });
});
