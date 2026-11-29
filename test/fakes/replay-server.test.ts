// Replay sends what was recorded: a JSON body stored parsed must reach the adapter as JSON that
// parses to the value Calibre sent (ADR-0015).
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BOOK_IDS, LIBRARY } from "./record-targets.js";
import type { Recording } from "./recording.js";
import { type ReplayServer, startReplayServer } from "./replay-server.js";

// SHA-256 of JSON.stringify(JSON.parse(body)) of the /ajax/books recording as committed at 48e35d6,
// when `body` was still one string. A re-record that changes this body updates the digest.
const BEFORE_MIGRATION = "a67722144292fa20231e17cd7da240767b1a4cfe19a2aa1250c68f951608ad24";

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
