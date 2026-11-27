// A soft hyphen next to a line-end hyphen (#20, fast-check seed -821711706): the soft hyphen blocked
// the join and was then deleted, so a second pass joined what the first left split.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../../src/domain/book-text/normalise.js";

const pdf = (text: string): string => normaliseText(text, ruleSetsFor("pdftotext")).text;

describe("hyphen join around soft hyphens", () => {
  it("joins when a soft hyphen opens the next line, in one pass", () => {
    const once = pdf("Ж-\n­ß");
    expect([once, pdf(once)]).toEqual(["Жß", "Жß"]);
  });

  it("joins when a soft hyphen comes before the line-end hyphen", () => {
    expect(pdf("inter­-\nnational")).toBe("international");
  });
});
