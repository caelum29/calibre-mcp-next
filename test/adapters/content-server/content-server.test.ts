// Adapter contract: the Content Server adapter against the replay server (ADR-0015).
import { afterEach, describe, expect, it } from "vitest";
import type { ContentServerSettings } from "../../../src/app/ports/content-server.js";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { ManualClock } from "../../fakes/manual-clock.js";
import { startReplayServer, type ReplayOptions, type ReplayServer } from "../../fakes/replay-server.js";

const started: ReplayServer[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((s) => s.close()));
});

async function replay(options?: ReplayOptions): Promise<ReplayServer> {
  const server = await startReplayServer(options);
  started.push(server);
  return server;
}

function settings(serverUrl: string, over: Partial<ContentServerSettings> = {}): ContentServerSettings {
  return {
    serverUrl,
    requestTimeoutMs: 1000,
    maxRetries: 2,
    retryBaseDelayMs: 1,
    totalDeadlineMs: 5000,
    ...over,
  };
}

describe("libraryInfo, anonymous", () => {
  it("reads the Test library and the Calibre version from the Server header", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: true,
      value: {
        libraries: [{ id: "test-library", name: "test-library" }],
        defaultLibraryId: "test-library",
        calibreVersion: { text: "9.20.0", major: 9, minor: 20, patch: 0 },
        authScheme: "none",
      },
    });
    expect(server.requests.map((r) => r.authorization)).toEqual([undefined]);
  });

  it("returns login_required when the server answers 401 and no login is set", async () => {
    const server = await replay({ login: { scheme: "digest", username: "reader", password: "pw" } });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "login_required", retryable: false, url: server.url } });
  });
});

describe.each(["digest", "basic"] as const)("libraryInfo, %s login", (scheme) => {
  const login = { scheme, username: "reader", password: "pw" } as const;

  it("answers the challenge and succeeds", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    const result = await adapter.libraryInfo();
    expect(result.ok && result.value.authScheme).toBe(scheme);
    expect(server.requests.at(-1)?.authorization).toMatch(scheme === "digest" ? /^Digest / : /^Basic /);
  });

  it("returns login_refused, not a throw, for a wrong password", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "wrong" }));
    expect(await adapter.libraryInfo()).toEqual({
      ok: false,
      error: { code: "login_refused", retryable: false, url: server.url, username: "reader" },
    });
  });

  it("reuses what it learned: the second call needs no extra 401 round-trip", async () => {
    const server = await replay({ login });
    const adapter = createContentServer(settings(server.url, { username: "reader", password: "pw" }));
    await adapter.libraryInfo();
    const before = server.requests.length;
    await adapter.ftsEnabled("test-library");
    expect(server.requests.length - before).toBe(1);
  });
});

describe("failures", () => {
  it("returns unreachable, retryable, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });

  it("times out after the configured retries and says so, retryable", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { maxRetries: 2 }), undefined, clock);
    const result = await adapter.libraryInfo();
    expect(result).toEqual({ ok: false, error: { code: "timeout", retryable: true, url: server.url, attempts: 3 } });
    expect(server.requests).toHaveLength(3);
  });

  it("gives every attempt the configured request timeout", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 700 }), undefined, clock);
    await adapter.libraryInfo();
    expect(clock.requested).toEqual([700, 700, 700]);
  });

  it("cuts a retry's timeout to what is left of the total deadline", async () => {
    const clock = new ManualClock();
    const server = await replay({ intercept: () => clock.holdAndExpire() });
    // the first attempt and its timeout take no time on the manual clock; the 100 ms backoff does
    const over = { requestTimeoutMs: 10_000, totalDeadlineMs: 5000, maxRetries: 1, retryBaseDelayMs: 100 };
    await createContentServer(settings(server.url, over), undefined, clock).libraryInfo();
    expect(clock.requested).toEqual([5000, 4900]);
  });

  it("times out on the real clock by default when the Content Server never answers", async () => {
    const server = await replay({ intercept: () => ({ hold: true }) });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 20, maxRetries: 0 }));
    expect(await adapter.libraryInfo()).toEqual({
      ok: false,
      error: { code: "timeout", retryable: true, url: server.url, attempts: 1 },
    });
  });

  it("retries a 5xx on a GET and then succeeds", async () => {
    const server = await replay({ intercept: (_t, attempt) => (attempt === 1 ? { status: 503 } : undefined) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result.ok).toBe(true);
    expect(server.requests).toHaveLength(2);
  });

  it("gives up on a persistent 5xx with server_error", async () => {
    const server = await replay({ intercept: () => ({ status: 502 }) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 502 },
    });
    expect(server.requests).toHaveLength(3);
  });

  it("does not retry a 4xx, and calls an unreadable body bad_response", async () => {
    const server = await replay({ intercept: () => ({ status: 200, body: "<html>not json</html>" }) });
    const result = await createContentServer(settings(server.url)).libraryInfo();
    expect(result).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 200 },
    });
    expect(server.requests).toHaveLength(1);
  });

  it("stops retrying when the total deadline is spent", async () => {
    const server = await replay({ intercept: () => ({ status: 503 }) });
    const clock = new ManualClock();
    const adapter = createContentServer(
      settings(server.url, { maxRetries: 50, retryBaseDelayMs: 200, totalDeadlineMs: 300 }),
      undefined,
      clock,
    );
    const result = await adapter.libraryInfo();
    expect(result.ok).toBe(false);
    // 200 ms slept after the first 503; the next backoff, 400 ms, would end past the 300 ms deadline
    expect(server.requests).toHaveLength(2);
    expect(clock.slept).toEqual([200]);
  });
});

describe("ftsEnabled", () => {
  it("reads fts_enabled for a Library from the recorded interface data", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).ftsEnabled("test-library")).toEqual({
      ok: true,
      value: true,
    });
  });

  it("calls a Library the server does not know bad_response", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).ftsEnabled("nolib");
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });
});

describe("bookCount", () => {
  it("asks for a search with zero results and reads its total", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).bookCount("test-library")).toEqual({ ok: true, value: 18 });
    expect(server.requests.map((r) => r.target)).toEqual(["/ajax/search/test-library?num=0"]);
  });

  it.each(['{"total_num": "8"}', '{"total_num": -1}', "[]"])(
    "calls a total it cannot read bad_response: %s",
    async (body) => {
      const server = await replay({ intercept: () => ({ body }) });
      const result = await createContentServer(settings(server.url)).bookCount("test-library");
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );
});

describe("search", () => {
  it("asks for the next page with an offset and the expression percent-encoded as typed", async () => {
    const server = await replay({ intercept: () => ({ body: '{"total_num": 212, "book_ids": [21, 22]}' }) });
    const result = await createContentServer(settings(server.url)).search("My Books", 'tags:"python" and #read:yes', {
      offset: 20,
      limit: 2,
    });
    expect(result).toEqual({ ok: true, value: { total: 212, bookIds: [21, 22] } });
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/My%20Books?query=tags%3A%22python%22%20and%20%23read%3Ayes&num=2&offset=20",
    ]);
  });

  it.each(['{"total_num": 2}', '{"total_num": 2, "book_ids": ["3"]}', '{"book_ids": []}'])(
    "calls a page it cannot read bad_response: %s",
    async (body) => {
      const server = await replay({ intercept: () => ({ body }) });
      const result = await createContentServer(settings(server.url)).search("test-library", "", {
        offset: 0,
        limit: 20,
      });
      expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );

  it("calls a 400 answer an invalid search expression and keeps Calibre's reason", async () => {
    // Hand-made body (ADR-0015 exception): Calibre 9.19 answers 400 when it meets a template, here
    // one stored in a Saved search, which the adapter cannot see in the expression (#172).
    // Not recorded: the status and text are those of Calibre's refusal of a template expression.
    const reason = "Templates are not allowed in search expressions";
    const query = 'search:"=risky"';
    const server = await replay({ intercept: () => ({ status: 400, body: reason }) });
    const result = await createContentServer(settings(server.url)).search("test-library", query, {
      offset: 0,
      limit: 20,
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query, reason },
    });
  });

  // #172: before Calibre 9.2.1 a template search runs code inside Calibre, so none is ever sent.
  it.each(['template:"program: 1#@#:n:=1"', "tags:fiction and (not TEMPLATE:x)"])(
    "refuses the template search %s as invalid_query, not retryable, sending no request",
    async (query) => {
      const server = await replay();
      const result = await createContentServer(settings(server.url)).search("test-library", query, {
        offset: 0,
        limit: 20,
      });
      expect(result).toMatchObject({
        ok: false,
        error: { code: "invalid_query", retryable: false, url: server.url, query },
      });
      expect(server.requests).toEqual([]);
    },
  );

  it("still sends a search whose quoted value only mentions template:", async () => {
    const server = await replay({ intercept: () => ({ body: '{"total_num": 1, "book_ids": [7]}' }) });
    const result = await createContentServer(settings(server.url)).search("test-library", 'title:"template: a novel"', {
      offset: 0,
      limit: 20,
    });
    expect(result).toEqual({ ok: true, value: { total: 1, bookIds: [7] } });
  });

  it("calls a 500 to an unclosed paren invalid_query after one healthy probe, without retrying the search", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).search("test-library", "(tags:detective", {
      offset: 0,
      limit: 20,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query: "(tags:detective" },
    });
    expect(!result.ok && result.error.code === "invalid_query" && result.error.reason).toMatch(/parenthesis/);
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/test-library?query=(tags%3Adetective&num=20",
      "/ajax/search/test-library?num=0",
    ]);
  });

  // #570, recorded on 9.20.0: Calibre has no id range form and answers `id:N..M` with 500 and no body.
  it("calls the 500 to the id range id:18..21 invalid_query after one healthy probe", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).search("test-library", "id:18..21", {
      offset: 0,
      limit: 100,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "invalid_query", retryable: false, url: server.url, query: "id:18..21" },
    });
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/test-library?query=id%3A18..21&num=100",
      "/ajax/search/test-library?num=0",
    ]);
  });

  it("keeps server_error for a 500 the empty-expression probe gets too, retrying only the probe", async () => {
    const server = await replay({ intercept: () => ({ status: 500 }) });
    const result = await createContentServer(settings(server.url)).search("test-library", "tags:detective", {
      offset: 0,
      limit: 20,
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 500 },
    });
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/test-library?query=tags%3Adetective&num=20",
      ...Array<string>(3).fill("/ajax/search/test-library?num=0"),
    ]);
  });

  it("keeps the search's server_error when the probe answers neither 200 nor 5xx", async () => {
    const server = await replay({
      intercept: (target) => ({ status: target.includes("query=") ? 500 : 404 }),
    });
    const result = await createContentServer(settings(server.url)).search("test-library", "tags:detective", {
      offset: 0,
      limit: 20,
    });
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 500 },
    });
  });

  it("retries a 500 to the empty expression as before, as there is nothing in it to fix", async () => {
    const server = await replay({ intercept: () => ({ status: 500 }) });
    const result = await createContentServer(settings(server.url)).search("test-library", "", { offset: 0, limit: 20 });
    expect(result).toEqual({
      ok: false,
      error: { code: "server_error", retryable: true, url: server.url, status: 500 },
    });
    expect(server.requests.map((r) => r.target)).toEqual(Array<string>(3).fill("/ajax/search/test-library?num=20"));
  });

  // #392: Calibre's comma lists; only its default order, title ascending alone, is left out.
  it("reads Calibre's 404 for a Field it cannot sort by as the Sort refused, a trailing newline too", async () => {
    const server = await replay({
      intercept: () => ({ status: 404, body: "nosuch,title is not a valid sort field\n" }),
    });
    const result = await createContentServer(settings(server.url)).search("test-library", "", {
      offset: 0,
      limit: 20,
      sort: "nosuch",
    });
    expect(result).toMatchObject({ ok: false, error: { code: "invalid_query", sort: "nosuch" } });
  });

  it.each([
    ["-title", "/ajax/search/test-library?num=20&sort=title&sort_order=desc"],
    ["title,-rating", "/ajax/search/test-library?num=20&sort=title,rating&sort_order=asc,desc"],
    ["-rating,series", "/ajax/search/test-library?num=20&sort=rating,series,title&sort_order=desc,asc,asc"],
  ])("sends the Sort %s as Calibre's sort and sort_order lists", async (sort, target) => {
    const server = await replay({ intercept: () => ({ body: '{"total_num": 0, "book_ids": []}' }) });
    await createContentServer(settings(server.url)).search("test-library", "", { offset: 0, limit: 20, sort });
    expect(server.requests.map((r) => r.target)).toEqual([target]);
  });
});

describe("bookSummaries", () => {
  // #456: the Metadata checks read each Book's ISBN from its summary.
  it("gives each Book's identifiers, and refuses a summary whose identifiers are not text", async () => {
    const entry =
      '"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []';
    const good = await replay({
      intercept: () => ({ body: `{"3": {${entry}, "identifiers": {"isbn": "0132350882"}}}` }),
    });
    expect(await createContentServer(settings(good.url)).bookSummaries("test-library", [3])).toMatchObject({
      ok: true,
      value: [{ id: 3, identifiers: { isbn: "0132350882" } }],
    });
    const bad = await replay({ intercept: () => ({ body: `{"3": {${entry}, "identifiers": {"isbn": 132350882}}}` }) });
    expect(await createContentServer(settings(bad.url)).bookSummaries("test-library", [3])).toMatchObject({
      ok: false,
      error: { code: "bad_response" },
    });
  });

  // #490: calibre_find_duplicates ranks a group's Target Book by the Formats a summary lists.
  it("gives each Book's Formats in upper case, and refuses a summary whose Formats are not text", async () => {
    const entry =
      '"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []';
    const good = await replay({ intercept: () => ({ body: `{"3": {${entry}, "formats": ["epub", "pdf"]}}` }) });
    expect(await createContentServer(settings(good.url)).bookSummaries("test-library", [3])).toMatchObject({
      ok: true,
      value: [{ id: 3, formats: ["EPUB", "PDF"] }],
    });
    const bad = await replay({ intercept: () => ({ body: `{"3": {${entry}, "formats": [3]}}` }) });
    expect(await createContentServer(settings(bad.url)).bookSummaries("test-library", [3])).toMatchObject({
      ok: false,
      error: { code: "bad_response" },
    });
  });

  it("leaves out an id no Book has, as Calibre answers it with null", async () => {
    const body =
      '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []}, "99": null}';
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [99, 3]);
    expect(result).toEqual({
      ok: true,
      value: [
        {
          id: 3,
          title: "A",
          authors: ["B"],
          lastModified: "2026-11-26T07:50:17+00:00",
          added: "2026-11-26T07:39:59+00:00",
          tags: [],
          // #456: a summary without identifiers has none
          identifiers: {},
          rating: 0,
          languages: [],
          customFields: [],
        },
      ],
    });
    expect(server.requests.map((r) => r.target)).toEqual(["/ajax/books/test-library?ids=99,3"]);
  });

  it("gives no author sort for a summary whose author_sort is not text (#458)", async () => {
    const body =
      '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": [], "author_sort": null}}';
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result.ok && result.value[0]?.authorSort).toBeUndefined();
    expect(result.ok).toBe(true);
  });

  it("calls a summary without tags bad_response, so a tag change never writes over unread tags (#243)", async () => {
    const body =
      '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00"}}';
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  it.each([
    ["a rating", '"rating": "5"'],
    ["a series", '"series": 7'],
    ["languages", '"languages": "eng"'],
    ["custom columns", '"user_metadata": []'],
  ])("calls a summary with %s of the wrong type bad_response (#246)", async (_, field) => {
    const body = `{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": [], ${field}}}`;
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  // #246: a Field Calibre has no value for is left out of the summary, as it is of a Book.
  it("leaves no key for a summary's null publisher and series, or its None pubdate", async () => {
    const body =
      '{"3": {"title": "A", "authors": ["B"], "last_modified": "M", "timestamp": "2026-11-26T07:39:59+00:00", "tags": [], "publisher": null, "series": null, "pubdate": "None"}}';
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    const summary = result.ok ? result.value[0] : undefined;
    expect(summary && ["publisher", "series", "published"].filter((key) => key in summary)).toEqual([]);
  });

  it("calls tags that are no list of names bad_response (#243)", async () => {
    const body =
      '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": "x"}}';
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  // Added after the #243 mutation run: each field is checked on its own, with last_modified present.
  // #179: the first two have no readable timestamp, the date a newest-first list shows; the third
  // no last_modified, which a Preview binds its Confirmation to (#34).
  it.each([
    '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "tags": []}}',
    '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": 1, "tags": []}}',
    '{"3": {"title": "A", "authors": ["B"], "timestamp": "2026-11-26T07:39:59+00:00", "tags": []}}',
    '{"3": {"title": 1, "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []}}',
    '{"3": {"title": "A", "authors": ["B", 2], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []}}',
    '{"3": {"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": ["x", 1]}}',
  ])("calls a summary with one unreadable field bad_response: %s", async (body) => {
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });

  it("asks nothing for no ids", async () => {
    const server = await replay();
    expect(await createContentServer(settings(server.url)).bookSummaries("test-library", [])).toEqual({
      ok: true,
      value: [],
    });
    expect(server.requests).toEqual([]);
  });

  it.each([
    '{"3": {"title": 1, "authors": []}}',
    '{"3": {"title": "A"}}',
    '{"3": "A"}',
    "[]",
    '{"3": {"title": "A", "authors": ["B"]}}',
  ])("calls metadata it cannot read bad_response: %s", async (body) => {
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });
});

/** Calibre's separators of a custom column that holds several values (json_codec.py). */
const several = (separator: string) => ({ cache_to_list: "|", ui_to_list: separator, list_to_ui: ", " });

const column = (name: string, datatype: string, value: unknown) => ({ name, datatype, "#value#": value });

describe("book", () => {
  const minimal = {
    title: "A",
    uuid: "u",
    authors: ["B"],
    formats: ["azw3"],
    last_modified: "2026-01-01T00:00:00+00:00",
    timestamp: "2025-12-31T00:00:00+00:00",
  };

  it("reads a Book with only the Fields every Book has, and a year-101 date as no date", async () => {
    const body = JSON.stringify({ ...minimal, pubdate: "0101-01-01T00:00:00+00:00", rating: null, tags: null });
    const server = await replay({ intercept: () => ({ body }) });
    const result = await createContentServer(settings(server.url)).book("My Books", 7);
    expect(result).toEqual({
      ok: true,
      value: {
        id: 7,
        uuid: "u",
        title: "A",
        authors: ["B"],
        formats: ["AZW3"],
        tags: [],
        rating: 0,
        identifiers: {},
        languages: [],
        lastModified: "2026-01-01T00:00:00+00:00",
        added: "2025-12-31T00:00:00+00:00",
        customFields: [],
      },
    });
    expect(server.requests.map((r) => r.target)).toEqual(["/ajax/book/7/My%20Books"]);
  });

  it("keeps each custom column's value as Calibre gives it: a list, a number, a yes/no", async () => {
    const userMetadata = {
      "#genre": column("Genre", "text", ["Crime", "Classic"]),
      "#pages": column("Pages", "int", 236),
      "#read": column("Read", "bool", false),
    };
    const server = await replay({
      intercept: () => ({ body: JSON.stringify({ ...minimal, user_metadata: userMetadata }) }),
    });
    const result = await createContentServer(settings(server.url)).book("test-library", 7);
    expect(result.ok && result.value?.customFields).toEqual([
      { key: "#genre", name: "Genre", datatype: "text", value: ["Crime", "Classic"] },
      { key: "#pages", name: "Pages", datatype: "int", value: 236 },
      { key: "#read", name: "Read", datatype: "bool", value: false },
    ]);
  });

  // #398: no recording holds Calibre's year-101 "undefined date", nor a text column holding "None"
  it("reads a custom date of year 101 as no value, and a text column's None as the text it is", async () => {
    const userMetadata = {
      "#read": column("Read", "datetime", "0101-01-01T00:00:00+00:00"),
      "#nick": column("Nick", "text", "None"),
    };
    const server = await replay({
      intercept: () => ({ body: JSON.stringify({ ...minimal, user_metadata: userMetadata }) }),
    });
    const result = await createContentServer(settings(server.url)).book("test-library", 7);
    expect(result.ok && result.value?.customFields).toEqual([
      { key: "#read", name: "Read", datatype: "datetime", value: null },
      { key: "#nick", name: "Nick", datatype: "text", value: "None" },
    ]);
  });

  it("gives a number only to a series-like column the Book is on, and keeps a null date null (#398)", async () => {
    const userMetadata = {
      "#list": { ...column("List", "series", "Classics"), "#extra#": null },
      "#gone": { ...column("Gone", "series", null), "#extra#": 1 },
      "#shelf": { ...column("Shelf", "text", "desk"), "#extra#": 3 },
      "#read": column("Read", "datetime", null),
    };
    const server = await replay({
      intercept: () => ({ body: JSON.stringify({ ...minimal, user_metadata: userMetadata }) }),
    });
    const result = await createContentServer(settings(server.url)).book("test-library", 7);
    expect(result.ok && result.value?.customFields).toStrictEqual([
      { key: "#list", name: "List", datatype: "series", value: "Classics" },
      { key: "#gone", name: "Gone", datatype: "series", value: null },
      { key: "#shelf", name: "Shelf", datatype: "text", value: "desk" },
      { key: "#read", name: "Read", datatype: "datetime", value: null },
    ]);
  });

  it("gives what separates the values of a custom column that holds several (#240)", async () => {
    const userMetadata = {
      "#genre": { ...column("Genre", "text", ["Crime"]), is_multiple2: several(",") },
      "#editors": { ...column("Editors", "text", ["Ann"]), is_multiple2: several("&") },
      "#shelf": { ...column("Shelf", "text", "desk"), is_multiple2: {} },
      "#odd": { ...column("Odd", "text", "x"), is_multiple2: { ui_to_list: 1 } },
    };
    const server = await replay({
      intercept: () => ({ body: JSON.stringify({ ...minimal, user_metadata: userMetadata }) }),
    });
    const result = await createContentServer(settings(server.url)).book("test-library", 7);
    expect(result.ok && result.value?.customFields).toEqual([
      { key: "#genre", name: "Genre", datatype: "text", value: ["Crime"], separator: "," },
      { key: "#editors", name: "Editors", datatype: "text", value: ["Ann"], separator: "&" },
      { key: "#shelf", name: "Shelf", datatype: "text", value: "desk" },
      { key: "#odd", name: "Odd", datatype: "text", value: "x" },
    ]);
  });

  it("calls any other 404 bad_response, not a missing Book", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "No library with id: nolib" }) });
    const result = await createContentServer(settings(server.url)).book("nolib", 3);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 404 } });
  });

  it.each([
    { ...minimal, title: 1 },
    { ...minimal, formats: "epub" },
    { ...minimal, rating: "5" },
    { ...minimal, series: 3 },
    { ...minimal, identifiers: { isbn: 1 } },
    { ...minimal, timestamp: undefined },
    { ...minimal, timestamp: 5 },
    { ...minimal, user_metadata: { "#x": { name: "X", datatype: "text", "#value#": { nested: true } } } },
    { ...minimal, user_metadata: { "#x": "X" } },
    { ...minimal, user_metadata: { "#x": { datatype: "text", "#value#": "a" } } },
    { ...minimal, user_metadata: { "#x": { name: "X", "#value#": "a" } } },
    ["not", "a", "book"],
  ])("calls metadata it cannot read bad_response: %j", async (json) => {
    const server = await replay({ intercept: () => ({ body: JSON.stringify(json) }) });
    const result = await createContentServer(settings(server.url)).book("test-library", 7);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
  });
});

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

// #223: a read sent as POST (ADR-0025), on the read path; every failure folds into `unknown`
describe("writeAccess", () => {
  it("sends one POST with no body to set_metadata at version 999 of the Library", async () => {
    const server = await replay();
    await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(server.requests.map(({ method, target, body }) => ({ method, target, size: body.length }))).toEqual([
      { method: "POST", target: "/cdb/cmd/set_metadata/999?library_id=test-library", size: 0 },
    ]);
  });

  it("answers a 500 with unknown, naming the status, and does not retry it", async () => {
    const server = await replay({ intercept: () => ({ status: 500 }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "unknown", reason: "HTTP 500" });
    expect(server.requests).toHaveLength(1);
  });

  it("answers a 404 without the version text with unknown", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "Not Found" }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "unknown", reason: "HTTP 404" });
  });

  it("answers a probe that never gets an answer with unknown, not a failure", async () => {
    const server = await replay({ intercept: () => ({ hold: true }) });
    const adapter = createContentServer(settings(server.url, { requestTimeoutMs: 20, maxRetries: 0 }));
    expect(await adapter.writeAccess("test-library")).toEqual({ access: "unknown", reason: "the probe timed out" });
  });

  it("shortens a long refusal to Calibre's first 300 characters", async () => {
    const server = await replay({ intercept: () => ({ status: 403, body: ` ${"x".repeat(400)} ` }) });
    const result = await createContentServer(settings(server.url)).writeAccess("test-library");
    expect(result).toEqual({ access: "refused", reason: "x".repeat(300) });
  });
});
