// Domain seam (#243, #288): the Confirmation of a calibre_update_books Preview by ids. It has its own
// purpose, and its call's digest also holds the change, so it cannot apply another change to the
// same Books (ticket example 4); a calibre_remove_books call has no change.
import { describe, expect, it } from "vitest";
import { canonicalChange } from "../../../src/domain/write/bulk-update.js";
import { callDigest, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const signer = new FakeSigner();
const books = [{ id: 12, lastModified: "2026-11-26T07:50:17+00:00" }];

/** The digest of a call that adds `addTags` to Book 12. */
const callAdding = (...addTags: string[]) =>
  callDigest(signer, { ids: [12], change: canonicalChange({ renameTags: [], addTags, removeTags: [] }) });

const issued = (call: string) =>
  issueBinding(signer, { shape: "books", purpose: "update_books", libraryId: "test-library", call, books }, NOW).token;

describe("an update_books Confirmation", () => {
  it("reads back with its Books for the same ids and change, in any order", () => {
    const token = issued(callAdding("a", "b"));
    expect(readBinding(signer, token, { purpose: "update_books", call: callAdding("b", "a"), now: NOW })).toMatchObject(
      {
        ok: true,
        value: { shape: "books", purpose: "update_books", books },
      },
    );
  });

  it.each([
    ["with another change", () => callAdding("b")],
    ["with no change", () => callDigest(signer, { ids: [12] })],
  ])("is other_call for a call %s", (_, call) => {
    const token = issued(callAdding("a"));
    expect(readBinding(signer, token, { purpose: "update_books", call: call(), now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });

  it("is unreadable as a remove_books Confirmation", () => {
    const call = callAdding("a");
    expect(readBinding(signer, issued(call), { purpose: "remove_books", call, now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });
});

describe("callDigest", () => {
  it("depends on the Signer's key, so the model cannot make one", () => {
    expect(callDigest(new FakeSigner("other"), { ids: [12] })).not.toBe(callDigest(signer, { ids: [12] }));
  });
});
