// The Book card's text (#630): it is for the human, so it shows a long value bare, without a fence.
import { describe, expect, it } from "vitest";
import { bookFields, formatBookDetails } from "../../../src/domain/book/book-details.js";
import { aBook } from "../../fakes/builders.js";

describe("formatBookDetails without a fence", () => {
  const long = "v".repeat(201);
  const book = bookFields(
    aBook({
      title: long,
      tags: [long],
      identifiers: { url: long },
      customFields: [{ key: "#shelf", name: "Shelf", datatype: "text", value: long }],
    }),
  );
  const lines = formatBookDetails({ libraryId: "My_Books", link: "http://localhost:8080/", book }).split("\n");

  it.each([`Tags: ${long}`, `Identifiers: url:${long}`, `Shelf (#shelf): ${long}`])("shows %s", (line) => {
    expect(lines).toContain(line);
  });

  it("shows the long title bare", () => {
    expect(lines[0]).toMatch(new RegExp(String.raw`^Book \d+ in Library My_Books: ${long}$`));
  });
});
