// The text built without a fence (#630): the Book card's, which is for the human, shows a long value bare.
import { describe, expect, it } from "vitest";
import { bookFields, formatBookDetails } from "../../../src/domain/book/book-details.js";
import { bookLine } from "../../../src/domain/book/book-line.js";
import { aBook } from "../../fakes/builders.js";

const long = "v".repeat(201);

function cardLines(): string[] {
  const book = bookFields(
    aBook({
      id: 7,
      title: long,
      tags: [long],
      identifiers: { url: long },
      customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: long }],
    }),
  );
  return formatBookDetails({ libraryId: "My_Books", link: "http://localhost:8080/", book }).split("\n");
}

describe("formatBookDetails without a fence", () => {
  it.each([
    `Book 7 in Library My_Books: ${long}`,
    `Tags: ${long}`,
    `Identifiers: url:${long}`,
    `Shelf (#shelf): ${long}`,
  ])("shows %s", (line) => {
    expect(cardLines()).toContain(line);
  });
});

describe("bookLine without a fence", () => {
  it("cuts a long author as any author list", () => {
    expect(bookLine({ id: 7, title: "Emma", authors: [long] })).toBe(`- Book 7: Emma — ${"v".repeat(99)}…`);
  });
});
