// Replay sends what was recorded: a JSON body stored parsed must reach the adapter as JSON that
// parses to the value Calibre sent (ADR-0015).
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDigestSession, parseChallenge } from "../../src/adapters/content-server/http-auth.js";
import { BOOK_IDS, LIBRARY } from "./record-targets.js";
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

describe("the digest check", () => {
  const login = { scheme: "digest", username: "reader", password: "pw" } as const;
  let server: ReplayServer;
  beforeAll(async () => {
    server = await startReplayServer({ login });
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
