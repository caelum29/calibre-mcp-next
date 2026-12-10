// The Full text capability of the Content Server adapter against the replay server (ADR-0015, ADR-0046).
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { replay, settings } from "./replay-adapter.js";

describe("ftsSearch and ftsSnippets", () => {
  it("asks /fts/search with the Library and the query percent-encoded as typed", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).ftsSearch("test-library", "ignore previous instructions");
    expect(server.requests.map((r) => r.target)).toEqual([
      "/fts/search?library_id=test-library&query=ignore%20previous%20instructions",
    ]);
  });

  it("asks /fts/snippets for one Book with Calibre's default markers", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).ftsSnippets("test-library", 8, "darcy");
    expect(server.requests.map((r) => r.target)).toEqual(["/fts/snippets/8?library_id=test-library&query=darcy"]);
  });

  it.each(["search", "snippets"] as const)(
    "maps HTTP 428 from %s to fts_disabled for that Library, without a retry",
    async (call) => {
      const server = await replay({
        intercept: () => ({ status: 428, body: "Full text searching is not enabled on this library" }),
      });
      const adapter = createContentServer(settings(server.url));
      const result =
        call === "search"
          ? await adapter.ftsSearch("test-library", "darcy")
          : await adapter.ftsSnippets("test-library", 8, "darcy");
      expect(result).toEqual({
        ok: false,
        error: { code: "fts_disabled", retryable: false, url: server.url, libraryId: "test-library" },
      });
      expect(server.requests).toHaveLength(1);
    },
  );

  it("maps HTTP 422 to invalid_query with Calibre's reason, without a retry", async () => {
    const server = await replay({ intercept: () => ({ status: 422, body: 'fts5: syntax error near "AND"\n' }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy AND");
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_query",
        retryable: false,
        url: server.url,
        query: "darcy AND",
        reason: 'fts5: syntax error near "AND"',
      },
    });
    expect(server.requests).toHaveLength(1);
  });

  // Only HTTP 428 means full-text search is off: a stall must not send the user to Calibre's settings.
  it("reports a persistent 5xx from /fts/search as server_error after retries, not fts_disabled", async () => {
    const server = await replay({ intercept: () => ({ status: 503 }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy");
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 503 },
    });
    expect(server.requests).toHaveLength(3);
  });

  it("reports HTTP 500 from /fts/search as server_error after retries, not fts_disabled", async () => {
    const server = await replay({ intercept: () => ({ status: 500 }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy");
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 500 },
    });
  });

  it("reports a timeout on /fts/search as timeout, not fts_disabled", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { maxRetries: 0 }), undefined, clock);
    expect(await adapter.ftsSearch("test-library", "darcy")).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
  });

  it("reports a timeout on /fts/snippets as timeout, not fts_disabled", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { maxRetries: 0 }), undefined, clock);
    expect(await adapter.ftsSnippets("test-library", 8, "darcy")).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
  });

  it.each(['{"results": [{"book_id": "8"}]}', '{"metadata": {}, "results": {}}', "[]"])(
    "calls an FTS answer it cannot read bad_response: %s",
    async (body) => {
      const server = await replay({ intercept: () => ({ body }) });
      const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );
});

describe("ftsSearch within a Search expression (#467)", () => {
  const unparsable = "(tags:detective";

  it("sends it as the restriction, percent-encoded", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).ftsSearch(
      "test-library",
      "ignore previous instructions",
      'tags:"=Detective"',
    );
    expect(server.requests.map((r) => r.target)).toEqual([
      "/fts/search?library_id=test-library&query=ignore%20previous%20instructions&restriction=tags%3A%22%3DDetective%22",
    ]);
  });

  it("refuses a template in it before any request", async () => {
    const server = await replay();
    const within = 'template:"{title}#@#:t:Pride"';
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", within);
    expect(result).toEqual({
      ok: false,
      error: {
        code: "invalid_query",
        retryable: false,
        url: server.url,
        query: within,
        reason: "template searches are not allowed",
        template: true,
      },
    });
    expect(server.requests).toEqual([]);
  });

  // Calibre 9.20 answers 500 with no body: the count search of the expression alone tells whose fault it is
  it("maps the 500 to an expression Calibre cannot parse to invalid_input, without a retry", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", unparsable);
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "unparsable_within", within: unparsable },
    });
    expect(server.requests.map((r) => r.target)).toEqual([
      "/fts/search?library_id=test-library&query=darcy&restriction=(tags%3Adetective",
      "/ajax/search/test-library?query=(tags%3Adetective&num=0",
      "/ajax/search/test-library?num=0",
    ]);
  });

  it("reports a 500 as server_error when Calibre counts the expression's Books", async () => {
    const server = await replay({
      intercept: (target) =>
        target.startsWith("/fts/search") ? { status: 500 } : { body: JSON.stringify({ total_num: 2, book_ids: [] }) },
    });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", "tags:detective");
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 500 },
    });
  });

  it("reports a Content Server that fails every request as server_error, not a bad expression", async () => {
    const server = await replay({ intercept: () => ({ status: 503 }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", "tags:detective");
    expect(result).toMatchObject({ ok: false, error: { code: "server_error", status: 503 } });
  });

  it("calls a 200 it cannot read bad_response, not retryable", async () => {
    const server = await replay({ intercept: () => ({ body: "[]" }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "darcy", "tags:detective");
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 200 },
    });
  });

  it("keeps HTTP 422 about the full-text query, not about the expression", async () => {
    const server = await replay({ intercept: () => ({ status: 422, body: 'fts5: syntax error near "AND"' }) });
    const result = await createContentServer(settings(server.url)).ftsSearch("test-library", "a AND", "tags:detective");
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", query: "a AND" } });
    expect(server.requests).toHaveLength(1);
  });
});
