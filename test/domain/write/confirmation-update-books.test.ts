// Domain seam (#243): the Confirmation of a calibre_update_books Preview. It has its own purpose
// and also binds a digest of the call's change, so it cannot apply another change to the same
// Books (ticket example 4); a calibre_remove_books Confirmation keeps working without one.
import { describe, expect, it } from "vitest";
import { canonicalChange } from "../../../src/domain/write/bulk-update.js";
import {
  changeDigest,
  confirmsCall,
  issueConfirmation,
  readConfirmation,
} from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";
import { toBase64Url } from "../../../src/domain/kernel/base64url.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const signer = new FakeSigner();
const books = [{ id: 12, lastModified: "2026-11-26T07:50:17+00:00" }];
const digestOf = (addTags: string[]) =>
  changeDigest(signer, canonicalChange({ renameTags: [], addTags, removeTags: [] }));

const issued = (change: string) =>
  issueConfirmation(signer, { purpose: "update_books", libraryId: "test-library", ids: [12], books, change }, NOW);

describe("an update_books Confirmation", () => {
  it("reads back with its change digest", () => {
    const { token } = issued(digestOf(["a"]));
    expect(readConfirmation(signer, token, { purpose: "update_books", now: NOW })).toMatchObject({
      ok: true,
      value: { purpose: "update_books", ids: [12], change: digestOf(["a"]) },
    });
  });

  it("confirms a call with the same ids and change, and not one with another change", () => {
    const read = readConfirmation(signer, issued(digestOf(["a"])).token, { purpose: "update_books", now: NOW });
    if (!read.ok) throw new Error("unreadable");
    expect([confirmsCall(read.value, [12], digestOf(["a"])), confirmsCall(read.value, [12], digestOf(["b"]))]).toEqual([
      true,
      false,
    ]);
  });

  it("is unreadable as a remove_books Confirmation", () => {
    expect(readConfirmation(signer, issued(digestOf(["a"])).token, { purpose: "remove_books", now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });

  it("is a digest that depends on the Signer's key", () => {
    expect(changeDigest(new FakeSigner("other"), "x")).not.toBe(changeDigest(signer, "x"));
  });
});

describe("a remove_books Confirmation", () => {
  it("carries no change and still confirms its ids", () => {
    const { token } = issueConfirmation(
      signer,
      { purpose: "remove_books", libraryId: "test-library", ids: [12], books },
      NOW,
    );
    const read = readConfirmation(signer, token, { purpose: "remove_books", now: NOW });
    expect(read.ok && [read.value.change, confirmsCall(read.value, [12])]).toEqual([undefined, true]);
  });
});

// Added after the #243 mutation run: a change that is no string reads as no Confirmation.
describe("an update_books Confirmation whose change is not a string", () => {
  it("is unreadable", () => {
    const payload = toBase64Url(
      JSON.stringify({
        v: 2,
        purpose: "update_books",
        libraryId: "L",
        ids: [12],
        books: [],
        change: 7,
        expiresAt: NOW + 1,
      }),
    );
    expect(
      readConfirmation(signer, `${payload}.${signer.sign(payload)}`, { purpose: "update_books", now: NOW }),
    ).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});
