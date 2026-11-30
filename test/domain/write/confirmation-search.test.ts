// Domain seam (#244): the search-shape Confirmation of a calibre_update_books Preview. It binds the
// query, the number of Books it found and one digest of every (Book id, last_modified) pair, so it
// stays small for 500 Books (ADR-0035); any Book added, gone or changed makes the digest differ.
// The token-shape version is bumped, so a token of the earlier shape is refused, never misread.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createHmacSigner } from "../../../src/adapters/runtime/hmac-signer.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";
import {
  issueConfirmation,
  issueSearchConfirmation,
  readConfirmation,
  readSelectionConfirmation,
  searchChangedSincePreview,
  selectionDigest,
} from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const QUERY = 'tags:"=python" and not identifiers:isbn:true';
const signer = new FakeSigner();

const versions = (ids: number[], lastModified = PREVIEWED) => ids.map((id) => ({ id, lastModified }));
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

const search = (digest: string) => ({
  purpose: "update_books" as const,
  libraryId: "test-library",
  query: QUERY,
  found: 3,
  digest,
  change: "change-digest",
});

describe("selectionDigest", () => {
  it("is the same for the same Books in any order", () => {
    expect(selectionDigest(signer, versions([3, 1, 2]))).toBe(selectionDigest(signer, versions([1, 2, 3])));
  });

  it.each([
    ["a Book is added", versions([1, 2, 3, 4])],
    ["a Book is gone", versions([1, 2])],
    ["another Book takes one's place", versions([1, 2, 4])],
    ["a Book changed", [...versions([1, 2]), { id: 3, lastModified: "2026-11-30T11:59:00+00:00" }]],
  ])("differs when %s", (_, current) => {
    expect(selectionDigest(signer, current)).not.toBe(selectionDigest(signer, versions([1, 2, 3])));
  });

  it("depends on the Signer's key, so the model cannot make one", () => {
    expect(selectionDigest(new FakeSigner("other"), versions([1]))).not.toBe(selectionDigest(signer, versions([1])));
  });
});

describe("a search Confirmation", () => {
  it("reads back with its query, count, digest and change", () => {
    const { token, expiresAt } = issueSearchConfirmation(signer, search("d1"), NOW);
    expect(readSelectionConfirmation(signer, token, { purpose: "update_books", now: NOW })).toEqual({
      ok: true,
      value: { ...search("d1"), expiresAt },
    });
  });

  it("is unreadable as a book_ids Confirmation, so calibre_remove_books never takes one", () => {
    const { token } = issueSearchConfirmation(signer, search("d1"), NOW);
    expect(readConfirmation(signer, token, { purpose: "update_books", now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });

  it("keeps a book_ids Confirmation readable through the same reader", () => {
    const { token } = issueConfirmation(
      signer,
      { purpose: "update_books", libraryId: "L", ids: [1], books: versions([1]), change: "c" },
      NOW,
    );
    expect(readSelectionConfirmation(signer, token, { purpose: "update_books", now: NOW })).toMatchObject({
      ok: true,
      value: { ids: [1], books: versions([1]) },
    });
  });

  it("is refused once expired", () => {
    const { token, expiresAt } = issueSearchConfirmation(signer, search("d1"), NOW);
    expect(readSelectionConfirmation(signer, token, { purpose: "update_books", now: expiresAt })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "expired" },
    });
  });

  it("stays under 1 KB for 500 Books, with the real HMAC Signer", () => {
    const root = mkdtempSync(join(tmpdir(), "confirmation-search-"));
    try {
      const hmac = createHmacSigner({ env: {}, dataDir: { root: () => root } });
      const digest = selectionDigest(hmac, versions(range(500)));
      const { token } = issueSearchConfirmation(hmac, { ...search(digest), found: 500 }, NOW);
      expect(token.length).toBeLessThan(1024);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("searchChangedSincePreview", () => {
  const previewed = { ...search(selectionDigest(signer, versions([1, 2, 3]))), expiresAt: NOW + 1 };

  it("holds when the search finds the same Books, unchanged", () => {
    expect(searchChangedSincePreview(previewed, 3, selectionDigest(signer, versions([3, 2, 1])))).toBe(false);
  });

  it("does not hold when the search finds another number of Books", () => {
    expect(searchChangedSincePreview(previewed, 4, previewed.digest)).toBe(true);
  });

  it("does not hold when the digest differs", () => {
    expect(searchChangedSincePreview(previewed, 3, selectionDigest(signer, versions([1, 2, 4])))).toBe(true);
  });
});

describe("a token of the earlier shape (version 1)", () => {
  it("is unreadable", () => {
    const payload = toBase64Url(
      JSON.stringify({ v: 1, purpose: "remove_books", libraryId: "L", ids: [1], books: [], expiresAt: NOW + 1 }),
    );
    expect(
      readConfirmation(signer, `${payload}.${signer.sign(payload)}`, { purpose: "remove_books", now: NOW }),
    ).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
  });
});

// Added after the #244 mutation run: a well-signed search payload with any claim of the wrong type
// reads as no Confirmation, rather than as one with holes in it.
describe("a well-signed search payload that is not a search Confirmation", () => {
  const valid = {
    v: 2,
    purpose: "update_books",
    libraryId: "L",
    query: QUERY,
    found: 3,
    digest: "d",
    change: "c",
    expiresAt: NOW + 1,
  };
  const read = (claims: object) => {
    const payload = toBase64Url(JSON.stringify(claims));
    return readSelectionConfirmation(signer, `${payload}.${signer.sign(payload)}`, {
      purpose: "update_books",
      now: NOW,
    });
  };

  it("reads the valid payload these cases start from", () => {
    expect(read(valid).ok).toBe(true);
  });

  it.each<[string, object]>([
    ["a query that is no string", { ...valid, query: 7 }],
    ["a count that is no integer", { ...valid, found: 1.5 }],
    ["a count that is a string", { ...valid, found: "3" }],
    ["a digest that is no string", { ...valid, digest: 7 }],
    ["a change that is no string", { ...valid, change: 7 }],
    ["no change", { ...valid, change: undefined }],
  ])("is unreadable with %s", (_, claims) => {
    expect(read(claims)).toEqual({ ok: false, error: { code: "confirmation_invalid", reason: "unreadable" } });
  });
});
