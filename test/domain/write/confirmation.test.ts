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
    const payload = toBase64Url(JSON.stringify({ v: 1, purpose: "remove_books" }));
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
