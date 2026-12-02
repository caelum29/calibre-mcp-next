// The Server log facts of a Category item call (#240): the Library and the Books it listed or changed.
import { describe, expect, it } from "vitest";
import { itemFacts } from "../../../src/tools/kit/category-item-wire.js";

describe("itemFacts", () => {
  it("names the Library of a change the human declined", () => {
    const plan = { action: "remove", field: "tags", item: "Textbook" } as const;

    expect(itemFacts({ outcome: "declined", libraryId: "lib", plan })).toEqual({ libraryId: "lib" });
  });
});
