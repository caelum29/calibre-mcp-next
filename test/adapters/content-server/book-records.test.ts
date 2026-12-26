// The Book records capability of the Content Server adapter against the replay server (ADR-0015, ADR-0046).
import { describe, expect, it } from "vitest";
import { createContentServer } from "../../../src/adapters/content-server/content-server.js";
import { replay, settings } from "./replay-adapter.js";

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

// Added after the #581 mutation run: the search page's shape and the answers it is not. Hand-made
// bodies (ADR-0015 exception): Calibre never sends these, so no recording holds them.
const searchWith = async (status: number, body: string) => {
  const server = await replay({ intercept: () => ({ status, body }) });
  return createContentServer(settings(server.url)).search("test-library", "", { offset: 0, limit: 20 });
};

describe("search, what a page is", () => {
  it.each(["null", '{"total_num": 1.5, "book_ids": [1]}', '{"total_num": -1, "book_ids": []}'])(
    "calls a page it cannot read bad_response, without a throw: %s",
    async (body) => {
      expect(await searchWith(200, body)).toMatchObject({ ok: false, error: { code: "bad_response", status: 200 } });
    },
  );

  it("calls a 404 with a page's JSON bad_response, not a page", async () => {
    expect(await searchWith(404, '{"total_num": 1, "book_ids": [1]}')).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 404 },
    });
  });

  it("reads the sort-field text only on a 404 as the Sort refused", async () => {
    expect(await searchWith(403, "nosuch is not a valid sort field")).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 403 },
    });
  });
});

describe("bookSummaries, the answers that are no summaries", () => {
  const entry =
    '"title": "A", "authors": ["B"], "last_modified": "2026-11-26T07:50:17+00:00", "timestamp": "2026-11-26T07:39:59+00:00", "tags": []';

  it.each(["null", '"x"'])("calls a body that maps no ids bad_response, without a throw: %s", async (body) => {
    const server = await replay({ intercept: () => ({ body }) });
    expect(await createContentServer(settings(server.url)).bookSummaries("test-library", [3])).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 200 },
    });
  });

  it("leaves out an id the answer does not list at all", async () => {
    const server = await replay({ intercept: () => ({ body: `{"3": {${entry}}}` }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [99, 3]);
    expect(result).toMatchObject({ ok: true, value: [{ id: 3 }] });
  });

  it("leaves no formats key for a summary that lists none", async () => {
    const server = await replay({ intercept: () => ({ body: `{"3": {${entry}}}` }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", [3]);
    const summary = result.ok ? result.value[0] : undefined;
    expect(summary && "formats" in summary).toBe(false);
  });

  it("hands back a non-200 as bad_response with its status, without a throw", async () => {
    const server = await replay({ intercept: () => ({ status: 404, body: "No library with id: nolib" }) });
    expect(await createContentServer(settings(server.url)).bookSummaries("nolib", [3])).toEqual({
      ok: false,
      error: { code: "bad_response", retryable: false, url: server.url, status: 404 },
    });
  });
});

describe("book, the answers that are no Book", () => {
  it("fails as unreachable, not a throw, when nothing listens", async () => {
    const server = await replay();
    const url = server.url;
    await server.close();
    const result = await createContentServer(settings(url, { maxRetries: 0 })).book("test-library", 7);
    expect(result).toEqual({ ok: false, error: { code: "unreachable", retryable: true, url } });
  });

  it("reads Calibre's no-such-Book text only on a 404 as no Book", async () => {
    const server = await replay({ intercept: () => ({ status: 403, body: "No book with id: 7" }) });
    expect(await createContentServer(settings(server.url)).book("test-library", 7)).toMatchObject({
      ok: false,
      error: { code: "bad_response", status: 403 },
    });
  });
});

// #581: only Calibre's own lower-case title is its default order, left unsent; a Sort written
// "Title" names the Field as given, so it goes out as written
describe("search, a Sort by Title as written", () => {
  it("sends Title ascending as Calibre's sort and sort_order", async () => {
    const server = await replay({ intercept: () => ({ body: '{"total_num": 0, "book_ids": []}' }) });
    await createContentServer(settings(server.url)).search("test-library", "", { offset: 0, limit: 20, sort: "Title" });
    expect(server.requests.map((r) => r.target)).toEqual([
      "/ajax/search/test-library?num=20&sort=Title&sort_order=asc",
    ]);
  });
});

// #837: a use-case names any number of Books; the adapter keeps each request's URL short
const idsOf = (target: string): number[] => (target.split("?ids=")[1] ?? "").split(",").map(Number);
const entryOf = (id: number) => ({
  title: `Book ${id}`,
  authors: ["B"],
  last_modified: "2026-11-26T07:50:17+00:00",
  timestamp: "2026-11-26T07:39:59+00:00",
  tags: [],
});
/** `/ajax/books` for the ids one request names. */
const answerTo = (target: string): string =>
  JSON.stringify(Object.fromEntries(idsOf(target).map((id) => [id, entryOf(id)])));

describe("bookSummaries of more than 100 ids", () => {
  const ids = Array.from({ length: 250 }, (_, i) => 250 - i);

  it("reads them in requests of at most 100, in order, and answers them in the order asked", async () => {
    const server = await replay({ intercept: (target) => ({ body: answerTo(target) }) });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", ids);
    expect(result.ok && result.value.map((book) => book.id)).toEqual(ids);
    expect(server.requests.map((r) => idsOf(r.target))).toEqual([
      ids.slice(0, 100),
      ids.slice(100, 200),
      ids.slice(200),
    ]);
  });

  it.each([
    ["failed", { status: 404, body: "Not found" }],
    ["unreadable", { body: "[]" }],
  ])("ends the call at the first %s request", async (_, answer) => {
    const server = await replay({
      intercept: (target) => (idsOf(target).includes(150) ? answer : { body: answerTo(target) }),
    });
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", ids);
    expect(result).toMatchObject({ ok: false, error: { code: "bad_response" } });
    expect(server.requests).toHaveLength(2);
  });

  it("sends no request for no ids", async () => {
    const server = await replay();
    const result = await createContentServer(settings(server.url)).bookSummaries("test-library", []);
    expect(result).toEqual({ ok: true, value: [] });
    expect(server.requests).toEqual([]);
  });
});
