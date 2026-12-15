// What calibre_search_full_text says about a page of a longer list (#447): the range shown, the Cursor
// of the next page, a count without Books, a changed match list, and Books left without snippets.
import { describe, expect, it } from "vitest";
import { untrustedFence } from "../../../src/domain/book-text/untrusted-fence.js";
import {
  formatFullTextHits,
  type FullTextHit,
  type FullTextHits,
} from "../../../src/domain/full-text/full-text-hits.js";
import { describeFullTextCursor } from "../../../src/domain/full-text/full-text-hits.js";
import { fakeNonce } from "../../fakes/fake-nonce-source.js";

const book = (id: number, snippets: string[] | null = [`…>>Darcy<< in Book ${id}…`]): FullTextHit => ({
  id,
  title: `Book ${id}`,
  authors: ["Jane Austen"],
  snippets,
});

const page: FullTextHits = {
  libraryId: "Shelf",
  query: "darcy",
  total: 25,
  books: [book(111), book(112)],
  indexing: { left: 0, total: 3 },
  snippetsStoppedBy: null,
};

const linesOf = (hits: FullTextHits): string[] => formatFullTextHits(hits, untrustedFence(fakeNonce(1))).split("\n");

describe("formatFullTextHits for a page of a longer list", () => {
  it("names the Books it shows and its offset, then the Cursor of the next page", () => {
    const lines = linesOf({ ...page, offset: 10, nextCursor: "TOKEN" });
    expect(lines[0]).toBe(
      "25 Books matching darcy in Library Shelf (Calibre full-text search); showing Books 11–12 (offset 10).",
    );
    expect(lines).toContain("Next: cursor TOKEN");
  });

  it("says the last page is the last, and gives no Cursor", () => {
    const lines = linesOf({ ...page, offset: 23, books: [book(124), book(125)] });
    expect(lines[0]).toBe(
      "25 Books matching darcy in Library Shelf (Calibre full-text search); showing Books 24–25 (offset 23).",
    );
    expect(lines).toContain("This is the last page.");
  });

  it("keeps the first page's summary, with the Cursor of the second", () => {
    const lines = linesOf({ ...page, nextCursor: "TOKEN" });
    expect(lines[0]).toBe("25 Books matching darcy in Library Shelf (Calibre full-text search); showing the best 2.");
    expect(lines).toContain("Next: cursor TOKEN");
  });

  it("does not say it is the last page when all Books fit on the first", () => {
    const all: FullTextHits = { ...page, total: 2 };
    expect(linesOf(all)).not.toContain("This is the last page.");
  });

  it("says no Book is left from an offset past the end", () => {
    const past: FullTextHits = { ...page, total: 15, offset: 20, previousTotal: 25, books: [] };
    expect(linesOf(past)[0]).toBe(
      "No Books from offset 20 on: 15 Books match darcy in Library Shelf in all. Search again without a cursor.",
    );
  });
});

describe("formatFullTextHits for a count (limit 0)", () => {
  it("gives the total and says how to list the Books", () => {
    const counted: FullTextHits = { ...page, books: [] };
    const lines = linesOf(counted);
    expect(lines[0]).toBe("25 Books matching darcy in Library Shelf (Calibre full-text search).");
    expect(lines).toContain("None listed for limit 0: pass a limit above 0 to list them.");
  });
});

describe("formatFullTextHits for a match list that changed", () => {
  it("says how many Books matched on the page before and what to do", () => {
    expect(linesOf({ ...page, offset: 10, total: 24, previousTotal: 25 })).toContain(
      "The match list changed since the last page (was 25, now 24): a Book may repeat or be skipped. Search again without a cursor for a consistent list.",
    );
  });

  it("says nothing of a change when there was none", () => {
    expect(linesOf({ ...page, offset: 10 }).join("\n")).not.toContain("match list changed");
  });
});

describe("formatFullTextHits when the time budget ran out", () => {
  const stopped: FullTextHits = {
    ...page,
    books: [book(101), book(102), book(103), book(104, null)],
    snippetsStoppedBy: "time_budget",
  };

  it("counts the Books with snippets and sends the model to calibre_search_in_book for the rest", () => {
    expect(linesOf(stopped)).toContain(
      "Snippets stopped at the time budget: 3 of 4 Books have snippets. For a Book without, pass its book_id to calibre_search_in_book for its passages.",
    );
  });

  it("does not call the stop a Calibre failure", () => {
    expect(linesOf(stopped).join("\n")).not.toContain("Calibre did not give them in time");
  });
});

const text = (hits: FullTextHits): string => linesOf(hits).join("\n");
const HINT = "Pass a higher limit";

describe("formatFullTextHits where the paging lines do not belong", () => {
  it("says one Book matches, in the singular, for an offset past the end", () => {
    expect(linesOf({ ...page, total: 1, offset: 5, books: [] })[0]).toBe(
      "No Books from offset 5 on: 1 Book matches darcy in Library Shelf in all. Search again without a cursor.",
    );
  });

  it("gives no match for a list that is empty now, whatever the Cursor's offset", () => {
    const none: FullTextHits = { ...page, total: 0, offset: 10, previousTotal: 25, books: [] };
    expect(linesOf(none)[0]).toBe("0 Books matching darcy in Library Shelf (Calibre full-text search).");
    expect(text(none)).not.toContain("No Books from offset");
  });

  it("does not offer to list Books when there are none to list", () => {
    expect(text({ ...page, total: 0, books: [] })).not.toContain("None listed");
  });

  it("neither ends nor extends a page past the end", () => {
    const past = text({ ...page, total: 15, offset: 20, books: [] });
    expect([past.includes("This is the last page."), past.includes(HINT)]).toEqual([false, false]);
  });

  it("asks for no higher limit of a count, a later page or a first page that shows everything", () => {
    expect(text({ ...page, books: [] })).not.toContain(HINT);
    expect(text({ ...page, offset: 10, nextCursor: "TOKEN" })).not.toContain(HINT);
    expect(text({ ...page, total: 2 })).not.toContain(HINT);
  });

  it("says Calibre failed when that stopped the snippets", () => {
    expect(text({ ...page, snippetsStoppedBy: "timeout" })).toContain("Snippets stopped early (timeout)");
  });
});

describe("describeFullTextCursor", () => {
  it("says an unreadable cursor was not issued by this tool", () => {
    expect(describeFullTextCursor({ code: "invalid_cursor", reason: "unreadable" })).toBe(
      "This cursor was not issued by calibre_search_full_text of this server. Pass the cursor exactly as the last result gave it, or search again without one.",
    );
  });

  it("says another search's cursor needs the same query, within and library_id", () => {
    expect(describeFullTextCursor({ code: "invalid_cursor", reason: "other_search" })).toContain(
      "the same query, within and library_id it came from",
    );
  });
});

describe("formatFullTextHits for a page past the end", () => {
  it("is not a count: it does not say limit 0 listed none", () => {
    expect(text({ ...page, total: 15, offset: 20, books: [] })).not.toContain("None listed");
  });
});
