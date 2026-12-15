// What calibre_search_notes says (#181): whole texts of a page and of one item's Note, pinned line by
// line, each Note's line ending with its Books query (#395), and the cursor messages.
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND, untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import { foundNote, type FoundNotes } from "../../../src/domain/notes/found-notes.js";
import { NOTES_LIMIT, describeNoteCursor, formatFoundNotes } from "../../../src/domain/notes/note-text.js";
import { fakeNonce } from "../../fakes/fake-nonce-source.js";

const fence = untrustedFence(fakeNonce(1));

const NEXT_CALLS =
  "To list an item's Books, call calibre_find_books with the query that ends its line. For an excerpt's whole Note, call calibre_search_notes with its category and item.";

const RUST = foundNote({ category: "tags", item: "Rust", text: "…intro to Rust…", excerpt: true });
const KLABNIK = foundNote({
  category: "authors",
  item: "Steve Klabnik",
  text: "Wrote the intro book on Rust.",
  excerpt: true,
});

const page = (over: Partial<FoundNotes>): FoundNotes => ({
  libraryId: "My_Books",
  form: { kind: "search", query: "intro" },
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
        `- tags: Rust, excerpt — Books: tags:"=Rust"\n${fence.wrap("…intro to Rust…")}`,
        `- authors: Steve Klabnik, excerpt — Books: authors:"=Steve Klabnik"\n${fence.wrap("Wrote the intro book on Rust.")}`,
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

  it("says limit 0 listed none and how to list them, with the total", () => {
    expect(formatFoundNotes(page({ notes: [] }), fence, 0)).toBe(
      "2 Notes matching intro in Library My_Books. None listed for limit 0: pass a limit above 0 to list them.",
    );
  });

  it("names the one Note counted by limit 0 in the singular", () => {
    expect(formatFoundNotes(page({ total: 1, notes: [] }), fence, 0)).toBe(
      "1 Note matching intro in Library My_Books. None listed for limit 0: pass a limit above 0 to list them.",
    );
  });

  it("says a search with no match found none, also for limit 0", () => {
    expect(formatFoundNotes(page({ total: 0, notes: [] }), fence, 0)).toMatch(
      /^No Notes matching intro in Library My_Books\. 0 found, offset 0\. /,
    );
  });

  it("gives one item's whole Note with how to go on", () => {
    const austen = { category: "authors", item: "Jane Austen" };
    const found = page({
      form: { kind: "item", ref: austen },
      total: 1,
      notes: [foundNote({ ...austen, text: "A good first author.", excerpt: false })],
    });
    expect(formatFoundNotes(found, fence)).toBe(
      [
        "The Note on authors: Jane Austen in Library My_Books (1 found, offset 0):",
        UNTRUSTED_FENCE_LEGEND,
        `- authors: Jane Austen, whole Note — Books: authors:"=Jane Austen"\n${fence.wrap("A good first author.")}`,
        NEXT_CALLS,
      ].join("\n"),
    );
  });
});

/** The line naming a page's one Note on `item` of `category`. */
const lineOf = (category: string, item: string): string | undefined => {
  const note = foundNote({ category, item, text: "A Note.", excerpt: true });
  return formatFoundNotes(page({ total: 1, notes: [note] }), fence).split("\n")[2];
};

describe("each Note's Books query (#395)", () => {
  it("searches a tag that starts with a dot by an anchored regex, not as a hierarchy", () => {
    // as calibre_find_books takes it: `\\` inside the quotes, which Calibre reads as one backslash
    expect(lineOf("tags", ".net")).toBe(String.raw`- tags: .net, excerpt — Books: tags:"~^\\.net$"`);
  });

  it("escapes a double quote in the item's name inside the query's quotes", () => {
    expect(lineOf("authors", 'Dwayne "The Rock" Johnson')).toBe(
      String.raw`- authors: Dwayne "The Rock" Johnson, excerpt — Books: authors:"=Dwayne \"The Rock\" Johnson"`,
    );
  });

  it("says no exact search for an item of a Category Calibre cannot search exactly by name", () => {
    expect(lineOf("@reading", "Next up")).toBe("- @reading: Next up, excerpt — no exact search");
  });

  it("ends with how to list an item's Books from its line, teaching no search syntax", () => {
    const text = formatFoundNotes(page({}), fence);
    expect(text.endsWith(`\n${NEXT_CALLS}`)).toBe(true);
    expect(text).not.toContain(':"=<item>"');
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
    expect(NOTES_LIMIT).toEqual({ max: 50, default: 20, min: 0 });
  });
});
