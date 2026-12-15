// What calibre_search_full_text says when it shows fewer Books than match (#385): the hint states the
// tool's largest limit, which the report module owns, so the tool passes no number of its own.
import { describe, expect, it } from "vitest";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import {
  FULL_TEXT_HITS_LIMIT,
  formatFullTextHits,
  type FullTextHits,
} from "../../../src/domain/full-text/full-text-hits.js";
import { fakeNonce } from "../../fakes/fake-nonce-source.js";

const hits: FullTextHits = {
  libraryId: "Shelf",
  query: "darcy",
  total: 12,
  books: [{ id: 8, title: "Pride and Prejudice", authors: ["Jane Austen"], snippets: [] }],
  indexing: { left: 0, total: 3 },
  snippetsStoppedBy: null,
};

describe("formatFullTextHits", () => {
  it("names the largest limit, 50, when more Books match than it shows", () => {
    expect(
      formatFullTextHits(hits, untrustedFence(fakeNonce(1)))
        .split("\n")
        .at(-1),
    ).toBe("Pass a higher limit (up to 50) to see more Books, or narrow the query.");
  });
});

describe("formatFullTextHits for a search that found nothing", () => {
  it("gives the summary and the indexing note, one per line", () => {
    const none: FullTextHits = { ...hits, total: 0, books: [], indexing: { left: 1, total: 3 } };
    expect(formatFullTextHits(none, untrustedFence(fakeNonce(1)))).toBe(
      "0 Books matching darcy in Library Shelf (Calibre full-text search).\n" +
        "Calibre has 1 of 3 Book files still to index for full-text search, so some matches may be missing.",
    );
  });
});

describe("FULL_TEXT_HITS_LIMIT", () => {
  it("allows up to 50 Books a page, 5 by default, and 0 for the count", () => {
    expect(FULL_TEXT_HITS_LIMIT).toEqual({ max: 50, default: 5, min: 0 });
  });
});

/** The line after the summary line. */
const second = (h: FullTextHits): string | undefined =>
  formatFullTextHits(h, untrustedFence(fakeNonce(1))).split("\n")[1];

// #468: the sent `within` line appears only when the use-case names a rewritten one.
describe("formatFullTextHits with within", () => {
  const within: FullTextHits = { ...hits, total: 1, within: "tags:ddd" };

  it.each([
    ["absent", within],
    ["null", { ...within, sentWithin: null }],
  ])("names no sent expression when sentWithin is %s", (_, h) => {
    expect(second(h)).not.toMatch(/sent to Calibre/);
  });

  it("names the sent expression after the summary line when it differs", () => {
    expect(second({ ...within, sentWithin: "tags:ddd2" })).toBe("`within` sent to Calibre as tags:ddd2.");
  });
});
