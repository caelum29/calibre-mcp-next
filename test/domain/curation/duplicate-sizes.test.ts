// What the Books of a Duplicate group carry about their files (#491): a shared Format's sizes, and none
// when Calibre gives no size for one of them.
import { describe, expect, it } from "vitest";
import { summaryCandidate } from "../../../src/domain/curation/duplicate-report.js";
import { differFacts } from "../../../src/domain/curation/group-facts.js";
import { aBook } from "../../fakes/builders.js";

describe("differFacts: a shared Format's sizes", () => {
  it("leaves the sizes out when Calibre gives none for one Book", () => {
    const sized = { ...aBook({ id: 1, formats: ["PDF"] }), formatSizes: [{ format: "PDF", size: 10 }] };
    const books = [sized, aBook({ id: 2, formats: ["PDF"] })].map(summaryCandidate);
    const fact = differFacts(books).find(({ fact: name }) => name === "both_have_format");
    expect(fact).toEqual({ fact: "both_have_format", bookIds: [1, 2], value: "PDF" });
  });
});
