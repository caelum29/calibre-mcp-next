// Domain seam (#240, ADR-0037): the carriers shape of a Confirmation. It binds the Books that carry a
// Category item by their count and one digest of their ids, never their last_modified, so it stays
// small for any number of Books and an edit of another Field does not end it.
import { describe, expect, it } from "vitest";
import { fromBase64Url } from "../../../src/domain/kernel/base64url.js";
import {
  callDigest,
  carriersHeld,
  CONFIRMATION_TTL_MS,
  issueBinding,
  readBinding,
} from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-12-02T12:00:00Z");
const signer = new FakeSigner();
const call = callDigest(signer, { change: '["remove","tags","Textbook"]' });

const carriers = {
  purpose: "remove_category_item" as const,
  shape: "carriers" as const,
  libraryId: "test-library",
  call,
  bookIds: [14, 12, 13],
};

const binding = (bookIds = carriers.bookIds) => {
  const { token } = issueBinding(signer, { ...carriers, bookIds }, NOW);
  const read = readBinding(signer, token, { purpose: "remove_category_item", call, now: NOW });
  if (!read.ok) throw new Error(`unreadable: ${JSON.stringify(read)}`);
  return read.value;
};

describe("a carriers Confirmation", () => {
  it("reads back with the count of the Books and one digest of their ids", () => {
    expect(binding()).toEqual({
      purpose: "remove_category_item",
      shape: "carriers",
      libraryId: "test-library",
      call,
      found: 3,
      digest: expect.any(String) as unknown,
      expiresAt: NOW + CONFIRMATION_TTL_MS,
    });
  });

  it("holds no Book id, so it is as long for 5000 Books as for 3", () => {
    const many = Array.from({ length: 5000 }, (_, at) => at + 1);
    const { token } = issueBinding(signer, { ...carriers, bookIds: many }, NOW);
    expect(token.length).toBeLessThan(600);
    const claims: unknown = JSON.parse(fromBase64Url(token.split(".")[0] ?? ""));
    expect(claims).not.toHaveProperty("bookIds");
  });

  it("holds for the same Books in any order", () => {
    expect(carriersHeld(signer, binding(), [12, 13, 14])).toBe(true);
  });

  it.each([
    ["a Book more", [12, 13, 14, 15]],
    ["a Book fewer", [12, 13]],
    ["another Book in one's place", [12, 13, 15]],
    ["no Book", []],
  ])("does not hold with %s", (_, ids) => {
    expect(carriersHeld(signer, binding(), ids)).toBe(false);
  });

  it("is no Confirmation of the other Category item tool", () => {
    const { token } = issueBinding(signer, carriers, NOW);
    expect(readBinding(signer, token, { purpose: "rename_category_item", call, now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "unreadable" },
    });
  });

  it("is another call's when the change differs", () => {
    const { token } = issueBinding(signer, carriers, NOW);
    const other = callDigest(signer, { change: '["remove","tags","Fiction"]' });
    expect(readBinding(signer, token, { purpose: "remove_category_item", call: other, now: NOW })).toEqual({
      ok: false,
      error: { code: "confirmation_invalid", reason: "other_call" },
    });
  });
});
