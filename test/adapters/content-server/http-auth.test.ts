import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { basicHeader, createDigestSession, parseChallenge } from "../../../src/adapters/content-server/http-auth.js";
import { digestCheck, digestValid } from "../../fakes/replay-server.js";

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
    const first = session.header(login, "GET", "/ajax/library-info");
    const second = session.header(login, "GET", "/ajax/library-info");
    expect(digestValid(first, login, challenge.nonce)).toBe(true);
    expect(digestValid(second, login, challenge.nonce)).toBe(true);
    expect(first).toContain("nc=00000001");
    expect(second).toContain("nc=00000002");
    expect(digestValid(first, { ...login, password: "wrong" }, challenge.nonce)).toBe(false);
  });

  it("hashes the request's own method: a POST header is valid for a POST only", () => {
    if (challenge?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const session = createDigestSession(challenge);
    const post = session.header(login, "POST", "/cdb/set-fields/3/test-library");
    const get = session.header(login, "GET", "/cdb/set-fields/3/test-library");
    expect(digestCheck("POST")(post, login, challenge.nonce)).toBe(true);
    expect(digestCheck("GET")(post, login, challenge.nonce)).toBe(false);
    expect(digestCheck("POST")(get, login, challenge.nonce)).toBe(false);
  });

  it("answers a challenge without qop the old way, and echoes opaque", () => {
    const old = parseChallenge('Digest realm="r", nonce="n", opaque="o"');
    if (old?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const header = createDigestSession(old).header(login, "GET", "/x");
    expect(header).toContain('opaque="o"');
    expect(header).not.toContain("qop=");
  });
});

describe("basicHeader", () => {
  it("base64-encodes user:password", () => {
    expect(basicHeader({ username: "reader", password: "pw" })).toBe("Basic cmVhZGVyOnB3");
  });
});

describe("parseChallenge, beyond Calibre's own challenges", () => {
  it("reads a digest challenge whose realm happens to say basic as digest", () => {
    expect(parseChallenge('Digest realm="basic", nonce="n"')).toMatchObject({ scheme: "digest", realm: "basic" });
  });

  it("returns undefined for another scheme that carries a realm and a nonce", () => {
    expect(parseChallenge('Bearer realm="digest", nonce="n"')).toBeUndefined();
  });

  it("does not read the scheme name glued to an = as a parameter", () => {
    expect(parseChallenge('Digest=realm="r", nonce="n"')).toMatchObject({ scheme: "digest", realm: "r", nonce: "n" });
  });

  it.each([['"auth,auth-int"'], ['"auth-int, auth"']])("notes qop auth among the qop list %s", (qop) => {
    expect(parseChallenge(`Digest realm="r", nonce="n", qop=${qop}`)).toMatchObject({ qop: true });
  });

  it("gives a challenge without opaque no opaque key", () => {
    expect(parseChallenge('Digest realm="r", nonce="n"')).toStrictEqual({
      scheme: "digest",
      realm: "r",
      nonce: "n",
      qop: false,
      stale: false,
    });
  });
});

const md5 = (text: string): string => createHash("md5").update(text).digest("hex");

describe("digest session, field by field", () => {
  const login = { username: "reader", password: "pw" };
  it("names the MD5 algorithm and sends no opaque the challenge did not have", () => {
    const challenge = parseChallenge('Digest realm="r", nonce="n", qop="auth"');
    if (challenge?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const header = createDigestSession(challenge).header(login, "GET", "/x");
    expect(header).toContain(', algorithm="MD5", ');
    expect(header).not.toContain("opaque");
  });

  it("answers a challenge without qop with MD5(HA1:nonce:HA2)", () => {
    const noQop = parseChallenge('Digest realm="r", nonce="n"');
    if (noQop?.scheme !== "digest") throw new Error("fixture challenge must parse as digest");
    const header = createDigestSession(noQop).header(login, "GET", "/x");
    const expected = md5(`${md5("reader:r:pw")}:n:${md5("GET:/x")}`);
    expect(header).toContain(`response="${expected}"`);
  });
});
