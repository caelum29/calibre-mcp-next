// Domain seam (#276): what renaming an author does beyond a tag rename, computed from the author lists
// of the Books that carry it. Each example is a #360 recording on the Test library (docs/research/
// write-path.md §7): a Book moves only when its first author changes, and a merge on a Book that
// carries both names gives the target the merged author's place.
import { describe, expect, it } from "vitest";
import { authorRenameOf, authorsAfter } from "../../../src/domain/write/author-rename.js";

const SICP = ["Harold Abelson", "Gerald Jay Sussman", "Julie Sussman"];
const FEDERALIST = ["Alexander Hamilton", "John Jay", "James Madison"];

describe("authorsAfter", () => {
  it("gives the merge target the merged author's place and drops its own (Book 14)", () => {
    expect(authorsAfter(SICP, { item: "Julie Sussman", newName: "Harold Abelson" })).toEqual([
      "Gerald Jay Sussman",
      "Harold Abelson",
    ]);
  });

  it("renames a later author in place (Book 4)", () => {
    expect(authorsAfter(FEDERALIST, { item: "James Madison", newName: "J. Madison" })).toEqual([
      "Alexander Hamilton",
      "John Jay",
      "J. Madison",
    ]);
  });

  it("finds both names in any case, and writes the new name as given", () => {
    expect(
      authorsAfter(["julie sussman", "HAROLD ABELSON"], { item: "Julie Sussman", newName: "Harold Abelson" }),
    ).toEqual(["Harold Abelson"]);
  });

  it("changes only the case of an author", () => {
    expect(authorsAfter(["Arthur Conan Doyle"], { item: "Arthur Conan Doyle", newName: "arthur conan doyle" })).toEqual(
      ["arthur conan doyle"],
    );
  });
});

describe("authorRenameOf", () => {
  it("moves the Book whose first author is renamed, and computes the author's own sort (Book 5)", () => {
    const carriers = [{ id: 5, authors: ["Александр Пушкин"] }];
    expect(authorRenameOf({ item: "Александр Пушкин", newName: "Alexander Pushkin" }, carriers)).toEqual({
      movedBookCount: 1,
      firstMovedId: 5,
      ownSort: "computed",
      reordered: [],
      reorderedCount: 0,
    });
  });

  it("moves no Book when the renamed author is not the first (Book 4)", () => {
    const carriers = [{ id: 4, authors: FEDERALIST }];
    expect(authorRenameOf({ item: "James Madison", newName: "J. Madison" }, carriers)).toEqual({
      movedBookCount: 0,
      ownSort: "computed",
      reordered: [],
      reorderedCount: 0,
    });
  });

  it("names the new author order of a Book that carries both names, which moves, and keeps the target's sort (Book 14)", () => {
    const carriers = [{ id: 14, authors: SICP }];
    expect(authorRenameOf({ item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1 }, carriers)).toEqual({
      movedBookCount: 1,
      firstMovedId: 14,
      ownSort: "kept",
      reordered: [{ id: 14, authors: ["Gerald Jay Sussman", "Harold Abelson"] }],
      reorderedCount: 1,
    });
  });

  it("moves every Book of a change of case, the first in Calibre's order first (Books 10 and 3)", () => {
    const doyle = ["Arthur Conan Doyle"];
    const carriers = [
      { id: 10, authors: doyle },
      { id: 3, authors: doyle },
    ];
    expect(authorRenameOf({ item: "Arthur Conan Doyle", newName: "arthur conan doyle" }, carriers)).toMatchObject({
      movedBookCount: 2,
      firstMovedId: 10,
    });
  });

  it("does not reorder a merge's Books that carry only the merged author", () => {
    const carriers = [{ id: 8, authors: ["Jane Austen", "Julie Sussman"] }];
    expect(authorRenameOf({ item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1 }, carriers)).toMatchObject(
      {
        movedBookCount: 0,
        reordered: [],
        reorderedCount: 0,
      },
    );
  });

  it("names no author order, and moves no Book that carries both names, when the order was not recorded (merge with a query)", () => {
    const carriers = [
      { id: 14, authors: SICP },
      { id: 13, authors: ["Julie Sussman", "Johanna Hardin"] },
    ];
    const change = { item: "Julie Sussman", newName: "Harold Abelson", mergesInto: 1, orderUnrecorded: true };
    expect(authorRenameOf(change, carriers)).toEqual({
      movedBookCount: 1,
      firstMovedId: 13,
      ownSort: "kept",
      reordered: [],
      reorderedCount: 1,
    });
  });

  it("lists the first 20 reordered Books and counts them all", () => {
    const carriers = Array.from({ length: 25 }, (_, at) => ({ id: at + 1, authors: ["Ann", "Bob"] }));
    const rename = authorRenameOf({ item: "Bob", newName: "Ann", mergesInto: 25 }, carriers);
    expect([rename.reordered.length, rename.reordered[19]?.id, rename.reorderedCount]).toEqual([20, 20, 25]);
  });
});
