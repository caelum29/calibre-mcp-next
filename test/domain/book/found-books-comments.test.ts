// A page of Books whose `include` names comments, written without a fence: no Comments text at all (#680).
import { expect, it } from "vitest";
import { formatFoundBooks } from "../../../src/domain/book/found-books.js";

it("shows only the label of the Comments on a page written without a fence", () => {
  const page = {
    libraryId: "My_Books",
    query: "",
    sort: "title",
    total: 1,
    offset: 0,
    books: [{ id: 7, title: "Mort", authors: [], added: "", rating: 4, comments: "<p>Death takes an apprentice.</p>" }],
    include: "rating,comments",
    nextCursor: null,
    hints: [],
    sentQuery: null,
  };
  expect(formatFoundBooks(page, 20).split("\n")).toEqual([
    "Showing 1 of 1 Book in Library My_Books (offset 0, Books 1–1):",
    "- Book 7: Mort — rating 4 of 5 stars — comments below",
    "This is the last page.",
  ]);
});
