// Domain seam (#288): whether the human's yes to a Preview still holds for the Books read again. Each
// shape answers with the refusal a client sees: a books binding names the Books that changed or
// are gone, a search binding gives the two counts, since its digest names no Book (ADR-0035).
import { describe, expect, it } from "vitest";
import { heldSince, issueBinding, readBinding } from "../../../src/domain/write/confirmation.js";
import { FakeSigner } from "../../fakes/fake-signer.js";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const PREVIEWED = "2026-11-26T07:50:17+00:00";
const LATER = "2026-11-30T11:59:00+00:00";
const signer = new FakeSigner();

const versions = (ids: number[], lastModified = PREVIEWED) => ids.map((id) => ({ id, lastModified }));

/** The binding of a calibre_update_books Preview that showed Books 1, 2 and 3, as its token gives it back. */
function previewed(shape: "books" | "search") {
  const preview = { purpose: "update_books", shape, libraryId: "L", call: "c", books: versions([1, 2, 3]) } as const;
  const { token } = issueBinding(signer, preview, NOW);
  const read = readBinding(signer, token, { purpose: "update_books", call: "c", now: NOW });
  if (!read.ok) throw new Error(`the token is ${read.error.reason}`);
  return read.value;
}

describe("heldSince for a books binding", () => {
  it("is held when every Book still has the last_modified the Preview showed, in any order", () => {
    expect(heldSince(signer, previewed("books"), { found: 3, books: versions([3, 1, 2]) })).toBe("held");
  });

  it("names a Book edited since the Preview as changed, and one no longer there as gone", () => {
    const books = [...versions([1]), ...versions([2], LATER)];
    expect(heldSince(signer, previewed("books"), { found: 2, books })).toEqual({
      code: "confirmation_invalid",
      reason: "books_changed",
      changed: [2],
      gone: [3],
    });
  });

  it.each([
    ["only an edited Book", [...versions([1, 2]), ...versions([3], LATER)], { changed: [3], gone: [] }],
    ["only a Book that is gone", versions([2, 3]), { changed: [], gone: [1] }],
    ["a Book read without its last_modified", [...versions([1, 2]), { id: 3 }], { changed: [3], gone: [] }],
  ])("is refused for %s", (_, books, named) => {
    expect(heldSince(signer, previewed("books"), { found: books.length, books })).toMatchObject(named);
  });
});

describe("heldSince for a search binding", () => {
  it("is held when the search finds the same Books, unchanged, in any order", () => {
    expect(heldSince(signer, previewed("search"), { found: 3, books: versions([3, 1, 2]) })).toBe("held");
  });

  it.each([
    ["one more Book", 4, versions([1, 2, 3, 4])],
    ["one Book fewer", 2, versions([1, 2])],
    ["another Book in one's place", 3, versions([1, 2, 4])],
    ["a Book that changed", 3, [...versions([1, 2]), ...versions([3], LATER)]],
    ["more Books than were read", 501, []],
    ["another count of the same Books", 4, versions([1, 2, 3])],
  ])("is refused with both counts when the search finds %s", (_, found, books) => {
    expect(heldSince(signer, previewed("search"), { found, books })).toEqual({
      code: "confirmation_invalid",
      reason: "books_changed",
      changed: [],
      gone: [],
      found: { previewed: 3, now: found },
    });
  });

  it("is refused when the digest was made with another key", () => {
    const now = { found: 3, books: versions([1, 2, 3]) };
    expect(heldSince(new FakeSigner("other"), previewed("search"), now)).toMatchObject({ reason: "books_changed" });
  });
});
