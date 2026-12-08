// Domain seam: the text of a page of found Books, for the cases the tool tests do not reach.
import { describe, expect, it } from "vitest";
import {
  FOUND_BOOKS_LIMIT,
  describeInvalidCursor,
  formatFoundBooks,
  type FoundBooks,
} from "../../../src/domain/book/found-books.js";
import { searchHint } from "../../../src/domain/book/search-hints.js";

const page = (over: Partial<FoundBooks> = {}): FoundBooks => ({
  libraryId: "My_Books",
  query: "tags:python",
  sort: "title",
  total: 1,
  offset: 0,
  books: [{ id: 1, title: "Fluent Python", authors: ["Luciano Ramalho"], added: "2026-11-26T07:39:59+00:00" }],
  nextCursor: null,
  hints: [],
  sentQuery: null,
  ...over,
});

describe("formatFoundBooks", () => {
  it("says the last page is the last", () => {
    expect(formatFoundBooks(page(), 20)).toBe(
      "Showing 1 of 1 Book matching tags:python in Library My_Books (offset 0, Books 1–1):\n" +
        "- Book 1: Fluent Python — Luciano Ramalho\n" +
        "This is the last page.",
    );
  });

  it("numbers a later page from its offset", () => {
    const text = formatFoundBooks(
      page({ total: 45, offset: 40, books: [{ id: 9, title: "T", authors: ["A"], added: "" }] }),
      20,
    );
    expect(text.split("\n")[0]).toBe(
      "Showing 1 of 45 Books matching tags:python in Library My_Books (offset 40, Books 41–41):",
    );
  });

  it("tells a cursor past the end to start again, as Books may have gone since", () => {
    expect(formatFoundBooks(page({ total: 12, offset: 20, books: [] }), 20)).toBe(
      "No Books from offset 20 on: 12 Books matching tags:python in Library My_Books in all. Search again without a cursor.",
    );
  });

  it("leaves out the author part of a Book with no authors", () => {
    expect(formatFoundBooks(page({ books: [{ id: 2, title: "Anonymous", authors: [], added: "" }] }), 20)).toContain(
      "- Book 2: Anonymous\n",
    );
  });

  it("cuts a very long title, so one Book cannot fill the result budget", () => {
    const line = formatFoundBooks(page({ books: [{ id: 3, title: "x".repeat(5000), authors: ["A"], added: "" }] }), 20)
      .split("\n")
      .find((l) => l.startsWith("- Book 3"));
    expect(line).toBe(`- Book 3: ${"x".repeat(149)}… — A`);
  });
});

// #179: the newest-first list says its order and shows when each Book was added.
describe("formatFoundBooks newest first", () => {
  const sicp = {
    id: 14,
    title: "Structure and Interpretation of Computer Programs - 2nd Edition",
    authors: ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"],
    added: "2026-11-26T08:19:49+00:00",
  };

  it("says the Books are newest added first and ends each line with the date it was added", () => {
    expect(formatFoundBooks(page({ query: "", sort: "newest", books: [sicp] }), 20)).toBe(
      "Showing 1 of 1 Book in Library My_Books, newest added first (offset 0, Books 1–1):\n" +
        "- Book 14: Structure and Interpretation of Computer Programs - 2nd Edition — Harold Abelson, Gerald Jay Sussman, Julie Sussman — added 2026-11-26T08:19:49+00:00\n" +
        "This is the last page.",
    );
  });

  it("shows no added date in the list by title", () => {
    expect(formatFoundBooks(page({ books: [sicp] }), 20)).not.toContain("added");
  });
});

/** The summary line and the Book line of a one-Book page in `sort`. */
const lineOf = (sort: string, book: FoundBooks["books"][number]) =>
  formatFoundBooks(page({ query: "", sort, books: [book] }), 20)
    .split("\n")
    .slice(0, 2);

// #392: a page in any Sort names it, and each Book shows its value of the first Field.
describe("formatFoundBooks sorted by a Calibre Field", () => {
  const foundation = {
    id: 7,
    title: "Foundation and Empire",
    authors: ["Isaac Asimov"],
    added: "2026-11-26T07:39:59+00:00",
    rating: 4.5,
    series: { name: "Foundation", index: 2 },
    published: "1952-01-01T00:00:00+00:00",
    customFields: [
      { key: "#read", name: "Read", datatype: "datetime" as const, value: "2026-01-14T22:00:00+00:00" },
      { key: "#progress", name: "Progress", datatype: "int" as const, value: null },
    ],
  };
  const bare = { id: 8, title: "Bare", authors: [], added: "" };

  it.each([
    ["-rating", foundation, "Foundation and Empire — Isaac Asimov — 4.5 of 5 stars"],
    ["-rating", bare, "Bare — not rated"],
    ["series,-rating", foundation, "Foundation and Empire — Isaac Asimov — Foundation [2]"],
    ["series", bare, "Bare — no series"],
    ["PubDate", foundation, "Foundation and Empire — Isaac Asimov — 1952-01-01"],
    ["#read", foundation, "Foundation and Empire — Isaac Asimov — 2026-01-15"],
    ["#progress", foundation, "Foundation and Empire — Isaac Asimov — no value"],
  ])("names the Sort %s and ends the Book's line with its value", (sort, book, line) => {
    expect(lineOf(sort, book)).toEqual([
      `Showing 1 of 1 Book in Library My_Books, sorted by ${sort} (offset 0, Books 1–1):`,
      `- Book ${book.id}: ${line}`,
    ]);
  });

  it.each(["size", "#shelf", "-title", "authors"])(
    "adds nothing to the line for %s, a Field the page does not carry or already shows",
    (sort) => {
      expect(lineOf(sort, foundation)[1]).toBe("- Book 7: Foundation and Empire — Isaac Asimov");
    },
  );

  it("adds nothing for a custom column to a Book that carries no custom Fields", () => {
    expect(lineOf("#shelf", bare)[1]).toBe("- Book 8: Bare");
  });

  // #430: these three come from the one list of standard Fields, as text
  it.each([
    ["publisher", { publisher: "Gnome Press" }, "Gnome Press"],
    ["tags", { tags: ["SF", "Classic"] }, "SF, Classic"],
    ["languages", { languages: ["eng"] }, "eng"],
    ["publisher", {}, "no value"],
  ])("ends the Book's line with its %s, %j", (sort, fields, shown) => {
    expect(lineOf(sort, { ...bare, ...fields })[1]).toBe(`- Book 8: Bare — ${shown}`);
  });
});

describe("formatFoundBooks with an ISBN expanded (#237)", () => {
  const sent = "(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420)";
  const sentLine = `Sent to Calibre as ${sent}, so an ISBN matches in both forms (ISBN-10 and ISBN-13).`;
  const isbnPage = (over: Partial<FoundBooks> = {}) => page({ query: "isbn:0321127420", sentQuery: sent, ...over });

  it("names the expression sent on the line after the summary", () => {
    expect(formatFoundBooks(isbnPage(), 20).split("\n")).toEqual([
      "Showing 1 of 1 Book matching isbn:0321127420 in Library My_Books (offset 0, Books 1–1):",
      sentLine,
      "- Book 1: Fluent Python — Luciano Ramalho",
      "This is the last page.",
    ]);
  });

  it("names it for a search that found nothing, before any hint", () => {
    const text = formatFoundBooks(isbnPage({ total: 0, books: [], hints: ["A hint."] }), 20);
    expect(text).toBe(`0 Books matching isbn:0321127420 in Library My_Books.\n${sentLine}\nA hint.`);
  });

  it("names the one form of a 979 ISBN-13 without claiming both forms", () => {
    const only979 = "identifiers:isbn:9791090636071";
    const text = formatFoundBooks(page({ query: "isbn:979-10-90636-07-1", sentQuery: only979 }), 20);
    expect(text.split("\n")[1]).toBe(`Sent to Calibre as ${only979}.`);
  });

  it("claims both forms when one ISBN of several was sent in both", () => {
    const query = "isbn:9791090636071 or isbn:0321127420";
    const text = formatFoundBooks(page({ query, sentQuery: `identifiers:isbn:9791090636071 or ${sent}` }), 20);
    expect(text.split("\n")[1]).toBe(
      `Sent to Calibre as identifiers:isbn:9791090636071 or ${sent}, so an ISBN matches in both forms (ISBN-10 and ISBN-13).`,
    );
  });

  it("puts each hint on its own line after the expression sent, with Books found too", () => {
    expect(
      formatFoundBooks(isbnPage({ hints: ["One.", "Two."] }), 20)
        .split("\n")
        .slice(1, 5),
    ).toEqual([sentLine, "One.", "Two.", "- Book 1: Fluent Python — Luciano Ramalho"]);
  });

  it("puts the hints after the summary line of a count and of an empty later page", () => {
    expect(formatFoundBooks(page({ total: 2, books: [], hints: ["One."] }), 0).split("\n")[1]).toBe("One.");
    expect(formatFoundBooks(page({ total: 2, offset: 40, books: [], hints: ["One."] }), 20).split("\n")[1]).toBe(
      "One.",
    );
  });

  it("names it for a count", () => {
    expect(formatFoundBooks(isbnPage({ total: 2, books: [] }), 0).split("\n")[1]).toBe(sentLine);
  });
});

describe("searchHint", () => {
  const unclosed =
    'The expression has an unclosed quote ("), so Calibre searched the rest of it literally. Closed at the end, it reads tags:"detective"';

  it("points out an unclosed quote when nothing matched", () => {
    expect(searchHint('tags:"detective', 0)).toBe(unclosed);
  });

  it("says nothing when the quotes balance", () => {
    expect(searchHint('tags:"detective"', 0)).toBeNull();
  });

  it("says nothing when Books were found, as the literal search worked", () => {
    expect(searchHint('tags:"detective', 3)).toBeNull();
  });

  it("does not count a quote escaped with a backslash", () => {
    expect(searchHint(String.raw`title:"say \"hi\""`, 0)).toBeNull();
  });

  it("adds the hint as its own line after the empty result", () => {
    const text = formatFoundBooks(page({ query: 'tags:"detective', total: 0, books: [], hints: [unclosed] }), 20);
    expect(text).toBe(`0 Books matching tags:"detective in Library My_Books.\n${unclosed}`);
  });
});

describe("describeInvalidCursor", () => {
  it("tells a cursor this server never issued, an older one included, to be passed as given or dropped", () => {
    expect(describeInvalidCursor({ code: "invalid_cursor", reason: "unreadable" })).toBe(
      "This cursor was not issued by this server, or by an older version of it. Pass the cursor exactly as the last result gave it, or search again without one.",
    );
  });

  it("names the sort and library_id parameters for a cursor from another search", () => {
    expect(describeInvalidCursor({ code: "invalid_cursor", reason: "other_search" })).toBe(
      "This cursor continues a different search (another query, sort or library_id). Pass only the cursor, or the same query, sort and library_id it came from, or search again without one.",
    );
  });
});

describe("FOUND_BOOKS_LIMIT (#385)", () => {
  it("allows up to 50 Books a page, 20 by default, and 0 for the count alone", () => {
    expect(FOUND_BOOKS_LIMIT).toEqual({ max: 50, default: 20, min: 0 });
  });
});

describe("formatFoundBooks with a regex escaped again (#465)", () => {
  const regexReason = String.raw`a regex keeps the backslash Calibre's parser takes from \( and \).`;

  it("names the expression sent and why, on the line after the summary", () => {
    const sent = String.raw`tags:"~\\(x\\)"`;
    const text = formatFoundBooks(page({ query: String.raw`tags:"~\(x\)"`, sentQuery: sent }), 20);
    expect(text.split("\n")[1]).toBe(`Sent to Calibre as ${sent}, so ${regexReason}`);
  });

  it("shares one line with the ISBN forms when the query has both", () => {
    const sent = String.raw`(identifiers:isbn:9780321127426 or identifiers:isbn:0321127420) and tags:"~\\(x\\)"`;
    const query = String.raw`isbn:0321127420 and tags:"~\(x\)"`;
    const text = formatFoundBooks(page({ query, sentQuery: sent }), 20);
    expect(text.split("\n")[1]).toBe(
      `Sent to Calibre as ${sent}, so an ISBN matches in both forms (ISBN-10 and ISBN-13) and ${regexReason}`,
    );
  });
});
