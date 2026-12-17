// Replay sends what was recorded: a JSON body stored parsed must reach the adapter as JSON that
// parses to the value Calibre sent (ADR-0015).
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDigestSession, parseChallenge } from "../../src/adapters/content-server/http-auth.js";
import { BOOK_IDS, LIBRARY } from "./record-targets.js";
import type { Recording } from "./recording.js";
import { type ReplayServer, startReplayServer } from "./replay-server.js";

// SHA-256 of JSON.stringify(JSON.parse(body)) of the /ajax/books recording; first taken at 48e35d6,
// when `body` was still one string. A re-record that changes this body updates the digest: #350
// gave Books 10 and 15 a publisher, #177 gave Book 9 the tag `Editor's "pick"`, #397 gave every Book
// the new custom columns, #488 added Books 16 to 21.
const BEFORE_MIGRATION = "47dea4496f874d181b46126f844b93a7f13e4210e3b855db13ebd6cf7ddf8b44";

describe("replaying a recording", () => {
  let server: ReplayServer;
  beforeAll(async () => {
    server = await startReplayServer();
  });
  afterAll(() => server.close());

  it("sends the large /ajax/books JSON with the value it had before the migration", async () => {
    const response = await fetch(`${server.url}/ajax/books/${LIBRARY}?ids=${BOOK_IDS.join(",")}`);
    const body = Buffer.from(await response.arrayBuffer());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe(String(body.length));
    const value: unknown = JSON.parse(body.toString("utf8"));
    expect(createHash("sha256").update(JSON.stringify(value)).digest("hex")).toBe(BEFORE_MIGRATION);
  });
});

// ADR-0025: a write is replayed only for its own method, target and body. These recordings are
// hand-made for this test; the committed fixtures hold no write yet (#31 records them).
const SET_FIELDS = "/cdb/set-fields/3/test-library";
const ADD_BOOK = "/cdb/add-book/1/n/a.txt/test-library";
// sha-256 of the literal text in the comment, from `shasum -a 256`
const SHA_OF_PROBE = "bdb1ce08c77186b74f1f2261797fcf3c2c0fa95b4fd9230ff89632e722d31164"; // {"changes":{"tags":["probe"]}}
const SHA_OF_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // abc
const SHA_OF_B1_A2 = "a1d46c3cdb4e5795c8d637f80daeb578ebb1a9a65dc1ed5f11f51794c3c89f3a"; // {"b":1,"a":2}
const SHA_OF_BROKEN = "e7c88b76d4a69327d3a28463d819031a22489cc3b71c1eb67576132bc0aa4fa4"; // {"broken
const RAW_JSON_FILE = "/cdb/add-book/2/n/b.json/test-library";
const BROKEN = "/cdb/set-fields/4/test-library";

const written: Recording[] = [
  {
    method: "POST",
    target: SET_FIELDS,
    request: { json: { changes: { tags: ["probe"] } } },
    status: 200,
    headers: { "content-type": "application/json" },
    json: { "3": { tags: ["probe"] } },
  },
  {
    method: "POST",
    target: SET_FIELDS,
    request: { json: { changes: { title: "T", tags: ["two"] } } },
    status: 200,
    headers: { "content-type": "application/json" },
    json: { "3": { tags: ["two"] } },
  },
  {
    method: "POST",
    target: ADD_BOOK,
    request: { sha256: SHA_OF_ABC },
    status: 200,
    headers: { "content-type": "application/json" },
    json: { book_id: 16 },
  },
  {
    method: "POST",
    target: RAW_JSON_FILE,
    request: { sha256: SHA_OF_B1_A2 },
    status: 200,
    headers: { "content-type": "application/json" },
    json: { book_id: 17 },
  },
  {
    method: "POST",
    target: BROKEN,
    request: { sha256: SHA_OF_BROKEN },
    status: 400,
    headers: { "content-type": "text/plain" },
    encoding: "utf8",
    body: "not JSON",
  },
];

const postJson = (url: string, text: string) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: text });

describe("replaying a write", () => {
  const seen: { target: string; attempt: number; method: string }[] = [];
  let server: ReplayServer;
  beforeAll(async () => {
    server = await startReplayServer({
      extraRecordings: written,
      intercept: (target, attempt, method) => {
        seen.push({ target, attempt, method });
        return undefined;
      },
    });
  });
  afterAll(() => server.close());

  it("answers a POST with the recording of its body", async () => {
    const response = await postJson(`${server.url}${SET_FIELDS}`, '{"changes":{"tags":["probe"]}}');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ "3": { tags: ["probe"] } });
  });

  it("answers the same POST with another body with 404 naming the method and target", async () => {
    const response = await postJson(`${server.url}${SET_FIELDS}`, '{"changes":{"tags":["x"]}}');
    expect(response.status).toBe(404);
    expect(await response.text()).toContain(`POST ${SET_FIELDS}`);
  });

  it("answers a GET of a written target with 404 naming GET", async () => {
    const response = await fetch(`${server.url}${SET_FIELDS}`);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain(`GET ${SET_FIELDS}`);
  });

  it("matches a JSON body whose keys come in another order", async () => {
    const response = await postJson(`${server.url}${SET_FIELDS}`, '{"changes":{"tags":["two"],"title":"T"}}');
    expect(await response.json()).toEqual({ "3": { tags: ["two"] } });
  });

  it("matches a file body by the sha-256 of its bytes", async () => {
    const response = await fetch(`${server.url}${ADD_BOOK}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: "abc",
    });
    expect(await response.json()).toEqual({ book_id: 16 });
  });

  it("hashes the bytes of a body sent without a JSON content type, even when they parse as JSON", async () => {
    const body = new TextEncoder().encode('{"b":1,"a":2}');
    const response = await fetch(`${server.url}${RAW_JSON_FILE}`, { method: "POST", body });
    expect(await response.json()).toEqual({ book_id: 17 });
  });

  it("hashes the bytes of an octet-stream body that parses as JSON", async () => {
    const response = await fetch(`${server.url}${RAW_JSON_FILE}`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: '{"b":1,"a":2}',
    });
    expect(await response.json()).toEqual({ book_id: 17 });
  });

  it("hashes a JSON body that does not parse by its bytes", async () => {
    const response = await postJson(`${server.url}${BROKEN}`, '{"broken');
    expect(response.status).toBe(400);
  });

  it("reads a JSON content type with a charset", async () => {
    const response = await fetch(`${server.url}${SET_FIELDS}`, {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: '{ "changes": { "tags": ["probe"] } }',
    });
    expect(response.status).toBe(200);
  });

  it("answers a request with no recording as plain text", async () => {
    const response = await fetch(`${server.url}/ajax/nothing-here`);
    expect(response.headers.get("content-type")).toBe("text/plain");
  });

  it("records the method and body hash of each request", async () => {
    await postJson(`${server.url}${SET_FIELDS}`, '{ "changes": { "tags": ["probe"] } }');
    await fetch(`${server.url}/ajax/library-info`);
    expect(server.requests.slice(-2).map(({ method, target, bodyHash }) => ({ method, target, bodyHash }))).toEqual([
      { method: "POST", target: SET_FIELDS, bodyHash: SHA_OF_PROBE },
      { method: "GET", target: "/ajax/library-info", bodyHash: undefined },
    ]);
  });

  it("tells intercept the method of each request", async () => {
    await postJson(`${server.url}${SET_FIELDS}`, '{"changes":{"tags":["probe"]}}');
    expect(seen.at(-1)).toMatchObject({ target: SET_FIELDS, method: "POST" });
  });
});

// #712: each byte range of a Format answers only its own Range header
describe("replaying a byte range", () => {
  let server: ReplayServer;
  beforeAll(async () => {
    server = await startReplayServer();
  });
  afterAll(() => server.close());

  const pdf = (range?: string): Promise<Response> =>
    fetch(`${server.url}/get/PDF/10/${LIBRARY}`, range === undefined ? {} : { headers: { range } });

  it("answers a Range request with the recording of that range", async () => {
    const response = await pdf("bytes=512-1023");
    expect([response.status, response.headers.get("content-range")]).toEqual([206, "bytes 512-1023/1979583"]);
    expect((await response.arrayBuffer()).byteLength).toBe(512);
  });

  it("answers another range of the same target with 404", async () => {
    expect((await pdf("bytes=0-1")).status).toBe(404);
  });

  it("answers the target without a Range header with 404: no GET of the whole file is recorded", async () => {
    expect((await pdf()).status).toBe(404);
  });

  it("records the Range header of each request", async () => {
    await pdf("bytes=0-1023");
    expect(server.requests.at(-1)?.range).toBe("bytes=0-1023");
  });
});

describe("the digest check", () => {
  const login = { scheme: "digest", username: "reader", password: "pw" } as const;
  // a POST is answered only from a POST recording (ADR-0025): a hand-made one with no body
  const posted: Recording = {
    method: "POST",
    target: "/ajax/library-info",
    status: 200,
    headers: { "content-type": "application/json" },
    json: {},
  };
  let server: ReplayServer;
  beforeAll(async () => {
    server = await startReplayServer({ login, extraRecordings: [posted] });
  });
  afterAll(() => server.close());

  /** The header a client builds for `method` after the replay server's challenge. */
  async function headerFor(method: string): Promise<string> {
    const first = await fetch(`${server.url}/ajax/library-info`);
    const challenge = parseChallenge(first.headers.get("www-authenticate"));
    if (challenge?.scheme !== "digest") throw new Error("the replay server must challenge with digest");
    return createDigestSession(challenge).header(login, method, "/ajax/library-info");
  }

  it("accepts a POST whose header was hashed with POST", async () => {
    const authorization = await headerFor("POST");
    const response = await fetch(`${server.url}/ajax/library-info`, { method: "POST", headers: { authorization } });
    expect(response.status).toBe(200);
  });

  it("rejects a POST whose header was hashed with GET", async () => {
    const authorization = await headerFor("GET");
    const response = await fetch(`${server.url}/ajax/library-info`, { method: "POST", headers: { authorization } });
    expect(response.status).toBe(401);
  });
});
