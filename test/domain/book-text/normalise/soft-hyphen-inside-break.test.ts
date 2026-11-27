// A soft hyphen inside the line break itself, between the hyphen and the newline (#20, fast-check
// seed -1995230229): it blocked the join and was then deleted, so a second pass joined the word.
import { describe, expect, it } from "vitest";
import { normaliseText, ruleSetsFor } from "../../../../src/domain/book-text/normalise.js";

const pdf = (text: string): string => normaliseText(text, ruleSetsFor("pdftotext")).text;

describe("hyphen join with a soft hyphen inside the break", () => {
  it("joins a hyphen, soft hyphen, newline and lowercase in one pass", () => {
    const once = pdf("A‐­\nﬁ");
    expect([once, pdf(once)]).toEqual(["Afi", "Afi"]);
  });

  it("joins across a blank line with soft hyphens on it", () => {
    expect(pdf("inter-\n­ \nnational")).toBe("international");
  });
});
