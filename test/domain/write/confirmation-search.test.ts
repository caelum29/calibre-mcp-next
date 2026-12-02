// Domain seam (#244, #288): the search shape of a calibre_update_books Confirmation. It binds the
// number of Books the search found and one digest of every (Book id, last_modified) pair, so it
// stays small for 500 Books (ADR-0035). Its call binds the query, which the token does not hold.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import { fromBase64Url, toBase64Url } from "../../../src/domain/kernel/base64url.js";
import { callDigest, CONFIRMATION_TTL_MS, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const QUERY = 'tags:"=python" and not identifiers:isbn:true';
const signer = new FakeSigner();
const UNREADABLE = { ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } };
const OTHER = { ok: false, error: { code: "confirmation_invalid", reason: "other_call" } };

const versions = (ids: number[]) => ids.map((id) => ({ id, lastModified: PREVIEWED }));

const search = {
  shape: "search" as const,
  purpose: "update_books" as const,
  libraryId: "test-library",
  call: "call-of-the-search",
  books: versions([1, 2, 3]),
};

const read = (token: string, { now = NOW, call = search.call } = {}) =>
  readBinding(signer, token, { purpose: "update_books", call, now });

describe("a search Confirmation", () => {
  it("reads back as a search binding with the count of its Books and one digest of them", () => {
    const { token, expiresAt } = issueBinding(signer, search, NOW);
    expect(read(token)).toEqual({
      ok: true,
      value: {
        shape: "search",
        purpose: "update_books",
        libraryId: "test-library",
        call: "call-of-the-search",
        found: 3,
        digest: expect.any(String),
        expiresAt,
      },
    });
  });

  it("signs its shape and its call's digest, not the query or the Books", () => {
    const [payload = ""] = issueBinding(signer, search, NOW).token.split(".");
    const claims: unknown = JSON.parse(fromBase64Url(payload));
    expect(claims).toMatchObject({ v: 3, shape: "search", call: search.call, found: 3 });
    expect(claims).not.toHaveProperty("ids");
    expect(claims).not.toHaveProperty("query");
    expect(claims).not.toHaveProperty("books");
  });

  it("is unreadable for remove_books, whose Confirmations only have the books shape", () => {
    const payload = toBase64Url(
      JSON.stringify({
        v: 3,
        purpose: "remove_books",
        shape: "search",
        libraryId: "L",
        call: "c",
        found: 3,
        digest: "d",
        expiresAt: NOW + 1,
      }),
    );
    const token = `${payload}.${signer.sign(payload)}`;
    expect(readBinding(signer, token, { purpose: "remove_books", call: "c", now: NOW })).toEqual(UNREADABLE);
  });

  it("is refused once expired", () => {
    expect(read(issueBinding(signer, search, NOW).token, { now: NOW + CONFIRMATION_TTL_MS })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "expired" },
    });
  });

  it("stays under 1 KB for 500 Books, with the real HMAC Signer", () => {
    const root = mkdtempSync(join(tmpdir(), "confirmation-search-"));
    try {
      const hmac = createHmacSigner({ env: {}, dataDir: { root: () => root } });
      const books = versions(Array.from({ length: 500 }, (_, i) => i + 1));
      const call = callDigest(hmac, { query: QUERY, change: "{}" });
      expect(issueBinding(hmac, { ...search, call, books }, NOW).token.length).toBeLessThan(1024);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("a search Confirmation read for a call", () => {
  it("holds for the same query and change only", () => {
    const { token } = issueBinding(signer, { ...search, call: callDigest(signer, { query: QUERY, change: "a" }) }, NOW);
    expect(read(token, { call: callDigest(signer, { query: QUERY, change: "a" }) }).ok).toBe(true);
    expect(read(token, { call: callDigest(signer, { query: `${QUERY} `, change: "a" }) })).toEqual(OTHER);
    expect(read(token, { call: callDigest(signer, { query: QUERY, change: "b" }) })).toEqual(OTHER);
    expect(read(token, { call: callDigest(signer, { ids: [1, 2, 3], change: "a" }) })).toEqual(OTHER);
  });
});

/** `claims` as a payload the test's Signer signed, read for update_books. */
const readClaims = (claims: object) => {
  const payload = toBase64Url(JSON.stringify(claims));
  return read(`${payload}.${signer.sign(payload)}`);
};

// Added after the #244 mutation run: a well-signed search payload with any claim of the wrong type
// reads as no Confirmation, rather than as one with holes in it.
describe("a well-signed search payload that is not a search Confirmation", () => {
  const valid = {
    v: 3,
    purpose: "update_books",
    shape: "search",
    libraryId: "L",
    call: search.call,
    found: 3,
    digest: "d",
    expiresAt: NOW + 1,
  };

  it("reads the valid payload these cases start from", () => {
    expect(readClaims(valid).ok).toBe(true);
  });

  it.each<[string, object]>([
    ["a count that is no integer", { ...valid, found: 1.5 }],
    ["a count that is a string", { ...valid, found: "3" }],
    ["a digest that is no string", { ...valid, digest: 7 }],
    ["no digest", { ...valid, digest: undefined }],
    ["no call", { ...valid, call: undefined }],
    ["the claims of the books shape", { ...valid, shape: "books" }],
  ])("is unreadable with %s", (_, claims) => {
    expect(readClaims(claims)).toEqual(UNREADABLE);
  });
});
