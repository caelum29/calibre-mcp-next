// The one way a call names its Books (#918): three answers, and the refusal of two ways at once.
import { describe, expect, it } from "vitest";
import { namedSelection } from "../../../src/domain/book/named-selection.js";

describe("namedSelection", () => {
  it.each([
    ["book_ids", { bookIds: [7, "a-uuid"] }, { by: "book_ids", refs: [7, "a-uuid"] }],
    ["an empty book_ids", { bookIds: [] }, { by: "book_ids", refs: [] }],
    ["book_ids with a blank query", { query: "  ", bookIds: [7] }, { by: "book_ids", refs: [7] }],
    ["a query", { query: " tags:python " }, { by: "query", query: " tags:python " }],
    ["a query with an empty book_ids", { query: "tags:python", bookIds: [] }, { by: "query", query: "tags:python" }],
    ["neither", {}, { by: "nothing" }],
    ["a blank query alone", { query: " " }, { by: "nothing" }],
  ])("answers the one way for %s", (_what, request, named) => {
    expect(namedSelection(request)).toEqual({ ok: true, value: named });
  });

  it("refuses a query next to book_ids as selection_both", () => {
    expect(namedSelection({ query: "tags:python", bookIds: [7] })).toEqual({
      ok: false,
      error: { code: "invalid_input", reason: "selection_both" },
    });
  });
});
