// Domain seam (#34): the Confirmation token over a fake Signer. It round-trips what the Preview
// showed, expires, refuses a forged or foreign token without throwing, and tells which Books
// changed or vanished since the Preview (ADR-0003 point 2).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  changesSincePreview,
  CONFIRMATION_TTL_MS,
  confirmsCall,
  issueConfirmation,
  readConfirmation,
} from "../../../src/domain/write/confirmation.js";
import { fromBase64Url, toBase64Url } from "../../../src/domain/kernel/base64url.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const signer = new FakeSigner();
const PREVIEWED_AT = "2026-11-26T07:50:17+00:00";

const preview = {
  purpose: "remove_books" as const,
  libraryId: "test-library",
  ids: [3, 4, 999],
  books: [
    { id: 3, lastModified: "2026-11-26T07:50:17+00:00" },
    { id: 4, lastModified: "2026-11-26T07:50:17+00:00" },
  ],
};

const read = (token: string, now = NOW) => readConfirmation(signer, token, { purpose: "remove_books", now });

/** `claims` as a payload the test's Signer signed, whatever its shape. */
const signed = (claims: unknown): string => {
  const payload = toBase64Url(JSON.stringify(claims));
  return `${payload}.${signer.sign(payload)}`;
};

describe("Confirmation token", () => {
  it("reads back what the Preview showed, expiring CONFIRMATION_TTL_MS after it was issued", () => {
    const { token, expiresAt } = issueConfirmation(signer, preview, NOW);
    expect(expiresAt).toBe(NOW + CONFIRMATION_TTL_MS);
    expect(read(token)).toEqual({ ok: true, value: { ...preview, expiresAt: NOW + CONFIRMATION_TTL_MS } });
  });

  it("is URL-safe text, so a client cannot mangle it in transit", () => {
    expect(issueConfirmation(signer, preview, NOW).token).toMatch(/^[A-Za-z0-9_.-]+$/);
  });

  it("is accepted until its last millisecond and refused as expired from then on", () => {
    const { token } = issueConfirmation(signer, preview, NOW);
    expect(read(token, NOW + CONFIRMATION_TTL_MS - 1).ok).toBe(true);
    expect(read(token, NOW + CONFIRMATION_TTL_MS)).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "expired" },
    });
  });

  it("refuses a token whose id list was edited, keeping the original signature", () => {
    const { token } = issueConfirmation(signer, preview, NOW);
    const [payload = "", signature = ""] = token.split(".");
    const claims: unknown = JSON.parse(fromBase64Url(payload));
    const edited = typeof claims === "object" && claims !== null ? { ...claims, ids: [3, 4, 5] } : {};
    const forged = `${toBase64Url(JSON.stringify(edited))}.${signature}`;
    expect(read(forged)).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
  });

  it("refuses a token signed with another key", () => {
    const { token } = issueConfirmation(new FakeSigner("other-key"), preview, NOW);
    expect(read(token)).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
  });

  it("accepts a token signed by another Signer with the same key, as a second server process", () => {
    const { token } = issueConfirmation(new FakeSigner("test-key"), preview, NOW);
    expect(read(token).ok).toBe(true);
  });

  it("refuses rather than throws on any other string", () => {
    fc.assert(
      fc.property(fc.string(), (token) => {
        expect(read(token)).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
      }),
    );
  });

  it("refuses a well-signed payload that is not a Confirmation", () => {
    const payload = toBase64Url(JSON.stringify({ v: 2, purpose: "remove_books" }));
    expect(read(`${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});

describe("confirmsCall", () => {
  const confirmation = { ...preview, expiresAt: NOW };

  it("holds for the same ids in any order, repeats ignored", () => {
    expect(confirmsCall(confirmation, [999, 4, 3, 4])).toBe(true);
  });

  it("fails for a call with another id, or one id fewer", () => {
    expect([confirmsCall(confirmation, [3, 4, 5]), confirmsCall(confirmation, [3, 4])]).toEqual([false, false]);
  });
});

describe("changesSincePreview", () => {
  const confirmation = { ...preview, expiresAt: NOW };

  it("finds nothing when every Book still has the last_modified the Preview showed", () => {
    expect(changesSincePreview(confirmation, preview.books)).toEqual({ changed: [], gone: [] });
  });

  it("names a Book edited since the Preview as changed, and one no longer there as gone", () => {
    const current = [{ id: 4, lastModified: "2026-11-30T11:59:00+00:00" }];
    expect(changesSincePreview(confirmation, current)).toEqual({ changed: [4], gone: [3] });
  });
});

// Well-signed payloads this version never writes: an older or newer token, or a bug, must read as
// unreadable rather than as a Confirmation with holes in it (#34 mutation run).
describe("readConfirmation of a well-signed payload that is not a Confirmation", () => {
  const valid = {
    v: 2,
    purpose: "remove_books",
    libraryId: "test-library",
    ids: [3],
    books: [[3, PREVIEWED_AT]],
    expiresAt: NOW + 1,
  };

  it("reads the valid payload these cases start from", () => {
    expect(read(signed(valid)).ok).toBe(true);
  });

  it.each<[string, unknown]>([
    ["another version", { ...valid, v: 1 }],
    ["another purpose", { ...valid, purpose: "update_books" }],
    ["a Library ID that is no string", { ...valid, libraryId: 7 }],
    ["ids that are no list", { ...valid, ids: "3" }],
    ["an id of 0", { ...valid, ids: [3, 0] }],
    ["a negative id", { ...valid, ids: [-3] }],
    ["an id that is a string", { ...valid, ids: ["5"] }],
    ["a fractional id", { ...valid, ids: [1.5] }],
    ["books that are no list", { ...valid, books: {} }],
    ["a Book without its last_modified", { ...valid, books: [[3]] }],
    ["a Book with an extra entry", { ...valid, books: [[3, PREVIEWED_AT, "x"]] }],
    [
      "a Book whose id is not one",
      {
        ...valid,
        books: [
          [3, PREVIEWED_AT],
          [0, PREVIEWED_AT],
        ],
      },
    ],
    ["a Book whose last_modified is no string", { ...valid, books: [[3, 4]] }],
    ["a Book shaped like a list but an object", { ...valid, books: [{ 0: 3, 1: PREVIEWED_AT, length: 2 }] }],
    ["an expiry that is a string", { ...valid, expiresAt: String(NOW + 1) }],
    ["a fractional expiry", { ...valid, expiresAt: NOW + 0.5 }],
    ["null", null],
    ["a list", [valid]],
  ])("refuses %s", (_, claims) => {
    expect(read(signed(claims))).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
  });

  it("refuses a signed payload that is not base64url JSON", () => {
    const payload = "bm90IGpzb24";
    expect(read(`${payload}.${signer.sign(payload)}`)).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});

describe("confirmsCall on ids whose digits run together", () => {
  it("tells [1, 23] from [1, 2, 3]", () => {
    expect(confirmsCall({ ...preview, ids: [1, 23], expiresAt: NOW }, [1, 2, 3])).toBe(false);
  });
});
