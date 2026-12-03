// Domain seam (#292): the lines every Write report shares, as a pure unit. The whole texts built from
// them are tested per report (removal, bulk update, Category item).
import { describe, expect, it } from "vitest";
import { UNTRUSTED_FENCE_LEGEND } from "../../../src/domain/book-text/untrusted-fence.js";
import {
  bookCount,
  fencedNames,
  idList,
  missingFrom,
  named,
  notFoundLine,
} from "../../../src/domain/write/report-lines.js";

const federalist = { id: 4, title: "The Federalist Papers", authors: ["Alexander Hamilton", "John Jay"] };
const beowulf = { id: 5, title: "Beowulf", authors: [] };

describe("bookCount", () => {
  it.each([
    [0, "0 Books"],
    [1, "1 Book"],
    [3, "3 Books"],
  ])("counts %i as %s", (n, text) => {
    expect(bookCount(n)).toBe(text);
  });
});

describe("idList", () => {
  it("joins the ids in the order given", () => {
    expect(idList([7, 3, 9])).toBe("7, 3, 9");
  });
});

describe("named", () => {
  it("gives a Book's id, title and every author", () => {
    expect(named(federalist)).toBe("Book 4: The Federalist Papers, by Alexander Hamilton, John Jay");
  });

  it("leaves the authors out when the Book has none", () => {
    expect(named(beowulf)).toBe("Book 5: Beowulf");
  });
});

describe("fencedNames", () => {
  it("puts the legend first, then passes one name per line through wrap", () => {
    expect(fencedNames([federalist, beowulf], (text) => `<<\n${text}\n>>`)).toEqual([
      `${UNTRUSTED_FENCE_LEGEND} Titles and authors as Calibre stores them:`,
      "<<\nBook 4: The Federalist Papers, by Alexander Hamilton, John Jay\nBook 5: Beowulf\n>>",
    ]);
  });
});

describe("missingFrom", () => {
  it("gives the ids no found Book has, in the order asked", () => {
    expect(missingFrom([9, 4, 7, 5], [beowulf, federalist])).toEqual([9, 7]);
  });
});

describe("notFoundLine", () => {
  it("names the Library and the ids left out", () => {
    expect(notFoundLine("lib", [7, 9])).toEqual(["Not found in Library lib, so left out: 7, 9."]);
  });

  it("gives no line when every id is a Book", () => {
    expect(notFoundLine("lib", [])).toEqual([]);
  });
});
