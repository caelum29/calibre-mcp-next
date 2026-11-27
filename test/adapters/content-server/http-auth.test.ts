import { describe, expect, it } from "vitest";
import { basicHeader, createDigestSession, parseChallenge } from "../../../src/adapters/content-server/http-auth.js";
import { digestValid } from "../../fakes/replay-server.js";

// The challenge a real Calibre 9.19.0 sent (recorded in the Test library fixtures).
const CALIBRE = 'Digest realm="calibre", nonce="412bd11c95a9da590001:52344c8a", algorithm="MD5", qop="auth"';

describe("parseChallenge", () => {
  it("reads Calibre's digest challenge", () => {
    expect(parseChallenge(CALIBRE)).toEqual({
      scheme: "digest",
      realm: "calibre",
      nonce: "412bd11c95a9da590001:52344c8a",
      qop: true,
      stale: false,
    });
  });

  it("reads Calibre's basic challenge", () => {
    expect(parseChallenge('Basic realm="calibre", charset="UTF-8"')).toEqual({ scheme: "basic" });
  });

  it("keeps opaque and the stale flag, and notes a missing qop", () => {
    expect(parseChallenge('Digest realm="r", nonce="n", opaque="o", stale=TRUE')).toEqual({
      scheme: "digest",
      realm: "r",
      nonce: "n",
      qop: false,
      opaque: "o",
      stale: true,
    });
  });

  it.each([
    [null],
    [""],
    ["Bearer realm=x"],
    ['Digest nonce="n"'],
    ['Digest realm="r"'],
    ['Digest realm="r", nonce="n", algorithm=SHA-256'],
  ])("returns undefined for %j: not something this client can answer", (header) => {
    expect(parseChallenge(header)).toBeUndefined();
  });
});

describe("digest session", () => {
  const login = { scheme: "digest", username: "reader", password: "pw" } as const;
  const challenge = parseChallenge(CALIBRE);

  it("builds headers a digest verifier accepts, with a rising nonce count", () => {
    if (challenge?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const session = createDigestSession(challenge);
    const first = session.header(login, "/ajax/library-info");
    const second = session.header(login, "/ajax/library-info");
    expect(digestValid(first, login, challenge.nonce)).toBe(true);
    expect(digestValid(second, login, challenge.nonce)).toBe(true);
    expect(first).toContain("nc=00000001");
    expect(second).toContain("nc=00000002");
    expect(digestValid(first, { ...login, password: "wrong" }, challenge.nonce)).toBe(false);
  });

  it("answers a challenge without qop the old way, and echoes opaque", () => {
    const old = parseChallenge('Digest realm="r", nonce="n", opaque="o"');
    if (old?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const header = createDigestSession(old).header(login, "/x");
    expect(header).toContain('opaque="o"');
    expect(header).not.toContain("qop=");
  });
});

describe("basicHeader", () => {
  it("base64-encodes user:password", () => {
    expect(basicHeader({ username: "reader", password: "pw" })).toBe("Basic cmVhZGVyOnB3");
  });
});
