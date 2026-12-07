// What calibre_search_notes says (#181): whole texts of a page and of one item's Note, pinned line by
// line, and the cursor messages.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import type { FoundNotes } from "../../../src/domain/notes/found-notes.js";
import { NOTES_LIMIT, describeNoteCursor, formatFoundNotes } from "../../../src/domain/notes/note-text.js";
import { fakeNonce } from "../../fakes/fake-nonce-source.js";

const fence = untrustedFence(fakeNonce(1));

const NEXT_CALLS =
  "To list an item's Books, call calibre_find_books with the exact search <category>:\"=<item>\". For an excerpt's whole Note, call calibre_search_notes with its category and item.";

const RUST = { category: "tags", item: "Rust", text: "…intro to Rust…", excerpt: true };
const KLABNIK = { category: "authors", item: "Steve Klabnik", text: "Wrote the intro book on Rust.", excerpt: true };

const page = (over: Partial<FoundNotes>): FoundNotes => ({
  libraryId: "My_Books",
  query: "intro",
  ref: null,
  total: 2,
  offset: 0,
  notes: [RUST, KLABNIK],
  nextCursor: null,
  ...over,
});

describe("formatFoundNotes", () => {
  it("gives a later page its line numbers, one block per Note and the next cursor", () => {
    const text = formatFoundNotes(page({ total: 5, offset: 2, nextCursor: "abc" }), fence);
    expect(text).toBe(
      [
        "5 Notes matching intro in Library My_Books, offset 2, showing 3–4:",
        UNTRUSTED_FENCE_LEGEND,
        `- tags: Rust, excerpt\n${fence.wrap("…intro to Rust…")}`,
        `- authors: Steve Klabnik, excerpt\n${fence.wrap("Wrote the intro book on Rust.")}`,
        "Next: cursor abc",
        NEXT_CALLS,
      ].join("\n"),
    );
  });

  it("names one hit as one Note", () => {
    expect(formatFoundNotes(page({ total: 1, notes: [RUST] }), fence)).toMatch(
      /^1 Note matching intro in Library My_Books, offset 0, showing 1–1:\n/,
    );
  });

  it("says a cursor past the last Note has nothing more", () => {
    expect(formatFoundNotes(page({ total: 2, offset: 4, notes: [] }), fence)).toBe(
      "2 Notes matching intro in Library My_Books. None from offset 4 on: search again without a cursor.",
    );
  });

  it("gives one item's whole Note with how to go on", () => {
    const austen = { category: "authors", item: "Jane Austen" };
    const found = page({
      query: null,
      ref: austen,
      total: 1,
      notes: [{ ...austen, text: "A good first author.", excerpt: false }],
    });
    expect(formatFoundNotes(found, fence)).toBe(
      [
        "The Note on authors: Jane Austen in Library My_Books (1 found, offset 0):",
        UNTRUSTED_FENCE_LEGEND,
        `- authors: Jane Austen, whole Note\n${fence.wrap("A good first author.")}`,
        NEXT_CALLS,
      ].join("\n"),
    );
  });
});

describe("describeNoteCursor", () => {
  it("tells a cursor this tool did not issue from one of another search", () => {
    expect(describeNoteCursor({ code: "invalid_cursor", reason: "unreadable" })).toContain(
      "not issued by calibre_search_notes",
    );
    expect(describeNoteCursor({ code: "invalid_cursor", reason: "other_search" })).toContain(
      "another query or library_id",
    );
  });
});

describe("NOTES_LIMIT (#385)", () => {
  it("allows up to 50 Notes a page, 20 by default", () => {
    expect(NOTES_LIMIT).toEqual({ max: 50, default: 20 });
  });
});
