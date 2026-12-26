// Domain seam (#34, #288): the Confirmation token over a fake Signer. Issued and read, it gives back
// the binding of the Preview under an explicit shape, and it is refused without a throw when forged,
// foreign, expired, of an older version or issued for another call (ADR-0003 point 2).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { callDigest, CONFIRMATION_TTL_MS, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import { fromBase64Url, toBase64Url } from "../../../src/domain/kernel/base64url.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED_AT = "2026-11-26T07:50:17+00:00";
const signer = new FakeSigner();
const UNREADABLE = { ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } };

const preview = {
  shape: "books" as const,
  purpose: "remove_books" as const,
  libraryId: "test-library",
  call: "call-of-3-4-999",
  books: [
    { id: 3, lastModified: PREVIEWED_AT },
    { id: 4, lastModified: PREVIEWED_AT },
  ],
};

const read = (token: string, { now = NOW, call = preview.call } = {}) =>
  readBinding(signer, token, { purpose: "remove_books", call, now });

/** `claims` as a payload the test's Signer signed, whatever its shape. */
const signed = (claims: unknown): string => {
  const payload = toBase64Url(JSON.stringify(claims));
  return `${payload}.${signer.sign(payload)}`;
};

describe("Confirmation token", () => {
  it("reads back the binding of the Preview, expiring CONFIRMATION_TTL_MS after it was issued", () => {
    const { token, expiresAt } = issueBinding(signer, preview, NOW);
    expect(expiresAt).toBe(NOW + CONFIRMATION_TTL_MS);
    expect(read(token)).toEqual({ ok: true, value: { ...preview, expiresAt: NOW + CONFIRMATION_TTL_MS } });
  });

  it("signs its shape and its call's digest, not the ids or the query of the call", () => {
    const [payload = ""] = issueBinding(signer, preview, NOW).token.split(".");
    const claims: unknown = JSON.parse(fromBase64Url(payload));
    expect(claims).toMatchObject({ v: 3, shape: "books", call: preview.call });
    expect(claims).not.toHaveProperty("ids");
    expect(claims).not.toHaveProperty("query");
    expect(claims).not.toHaveProperty("change");
  });

  it("is URL-safe text, so a client cannot mangle it in transit", () => {
    expect(issueBinding(signer, preview, NOW).token).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it("is accepted until its last millisecond and refused as expired from then on", () => {
    const { token } = issueBinding(signer, preview, NOW);
    expect(read(token, { now: NOW + CONFIRMATION_TTL_MS - 1 }).ok).toBe(true);
    expect(read(token, { now: NOW + CONFIRMATION_TTL_MS })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "expired" },
    });
  });

  it("refuses a token whose Books were edited, keeping the original signature", () => {
    const { token } = issueBinding(signer, preview, NOW);
    const [payload = "", signature = ""] = token.split(".");
    const claims: unknown = JSON.parse(fromBase64Url(payload));
    const edited = typeof claims === "object" && claims !== null ? { ...claims, books: [[5, PREVIEWED_AT]] } : {};
    expect(read(`${toBase64Url(JSON.stringify(edited))}.${signature}`)).toEqual(UNREADABLE);
  });

  it("refuses a token signed with another key", () => {
    expect(read(issueBinding(new FakeSigner("other-key"), preview, NOW).token)).toEqual(UNREADABLE);
  });

  it("accepts a token signed by another Signer with the same key, as a second server process", () => {
    expect(read(issueBinding(new FakeSigner("test-key"), preview, NOW).token).ok).toBe(true);
  });

  it("refuses rather than throws on any other string", async () => {
    await fc.assert(
      fc.property(fc.string(), (token) => {
        expect(read(token)).toEqual(UNREADABLE);
      }),
    );
  });

  it("is unreadable for another purpose", () => {
    const { token } = issueBinding(signer, preview, NOW);
    expect(readBinding(signer, token, { purpose: "update_books", call: preview.call, now: NOW })).toEqual(UNREADABLE);
  });
});

/** A Confirmation of calling for Books 3, 4 and 999, read for a call for `ids`. */
const readFor = (ids: number[]) => {
  const { token } = issueBinding(signer, { ...preview, call: callDigest(signer, { ids: [3, 4, 999] }) }, NOW);
  return read(token, { call: callDigest(signer, { ids }) });
};

describe("a Confirmation read for a call", () => {
  it("holds for the same ids in any order, repeats ignored", () => {
    expect(readFor([999, 4, 3, 4]).ok).toBe(true);
  });

  it.each([
    ["another id", [3, 4, 5]],
    ["one id fewer", [3, 4]],
    ["ids whose digits run together with the Preview's", [3, 49, 99]],
  ])("is other_call for a call with %s", (_, ids) => {
    expect(readFor(ids)).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "other_call" } });
  });

  it("is expired before it is another call's", () => {
    const { token } = issueBinding(signer, preview, NOW);
    expect(read(token, { call: "another", now: NOW + CONFIRMATION_TTL_MS })).toMatchObject({
      error: { reason: "expired" },
    });
  });
});

// Well-signed payloads this version never writes: an older or newer token, or a bug, must read as
// unreadable rather than as a Confirmation with holes in it (#34 mutation run).
describe("a well-signed payload that is not a Confirmation", () => {
  const valid = {
    v: 3,
    purpose: "remove_books",
    shape: "books",
    libraryId: "test-library",
    call: preview.call,
    books: [[3, PREVIEWED_AT]],
    expiresAt: NOW + 1,
  };

  it("reads the valid payload these cases start from", () => {
    expect(read(signed(valid)).ok).toBe(true);
  });

  it("refuses a token as version 2 wrote it", () => {
    const { libraryId, books, expiresAt } = valid;
    expect(read(signed({ v: 2, purpose: "remove_books", libraryId, ids: [3], books, expiresAt }))).toEqual(UNREADABLE);
  });

  it.each<[string, unknown]>([
    ["version 2 with this version's claims", { ...valid, v: 2 }],
    ["another purpose", { ...valid, purpose: "update_books" }],
    ["no shape", { ...valid, shape: undefined }],
    ["a shape this version does not know", { ...valid, shape: "item" }],
    ["a Library ID that is no string", { ...valid, libraryId: 7 }],
    ["a call digest that is no string", { ...valid, call: 7 }],
    ["books that are no list", { ...valid, books: {} }],
    ["a Book without its last_modified", { ...valid, books: [[3]] }],
    ["a Book with an extra entry", { ...valid, books: [[3, PREVIEWED_AT, "x"]] }],
    ["a Book whose id is 0", { ...valid, books: [[0, PREVIEWED_AT]] }],
    ["a Book whose id is negative", { ...valid, books: [[-3, PREVIEWED_AT]] }],
    ["a Book whose id is fractional", { ...valid, books: [[1.5, PREVIEWED_AT]] }],
    ["a Book whose id is a string", { ...valid, books: [["5", PREVIEWED_AT]] }],
    ["a Book whose last_modified is no string", { ...valid, books: [[3, 4]] }],
    ["a Book shaped like a list but an object", { ...valid, books: [{ 0: 3, 1: PREVIEWED_AT, length: 2 }] }],
    ["one bad Book after a good one", { ...valid, books: [...valid.books, [0, PREVIEWED_AT]] }],
    ["an expiry that is a string", { ...valid, expiresAt: String(NOW + 1) }],
    ["a fractional expiry", { ...valid, expiresAt: NOW + 0.5 }],
    ["null", null],
    ["a list", [valid]],
  ])("refuses %s", (_, claims) => {
    expect(read(signed(claims))).toEqual(UNREADABLE);
  });

  it("refuses a signed payload that is not base64url JSON", () => {
    const payload = "bm90IGpzb24";
    expect(read(`${payload}.${signer.sign(payload)}`)).toEqual(UNREADABLE);
  });
});
