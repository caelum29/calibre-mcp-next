// The no_isbn finding points to calibre_find_isbn (#460, ADR-0041).
import { describe, expect, it } from "vitest";
import { runMetadataChecks } from "../../../src/domain/curation/metadata-check.js";

describe("the no_isbn fix", () => {
  it("names calibre_find_isbn as the way to find the ISBN", () => {
    const book = { id: 3, title: "Dune", authors: ["Frank Herbert"], identifiers: {}, tags: ["sf"] };
    const [issue] = runMetadataChecks([book], { checks: ["no_isbn"], narrowed: false });
    expect(issue?.fix.advice).toContain("calibre_find_isbn");
  });
});
