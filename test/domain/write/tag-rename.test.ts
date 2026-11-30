// Added after the #245 mutation run: the pure parts of rename_tags. Each added tag and each `to` of
// another tag takes the Library's spelling; a change of case changes a Book only while the Book
// spells the tag otherwise, and its reach counts the Books of the Selection that carry the tag.
import { describe, expect, it } from "vitest";
import type { BookVersion } from "../../../src/domain/book/book.js";
import { caseRenameReach, changesCase, inLibrarySpelling, tagsToSpell } from "../../../src/domain/write/tag-rename.js";

const rename = (from: string, to: string) => ({ from, to });

const book = (id: number, tags: string[]): BookVersion => ({
  id,
  title: `T${id}`,
  authors: [],
  lastModified: "2026-11-26T07:50:17+00:00",
  tags,
});

describe("tagsToSpell and inLibrarySpelling", () => {
  const change = {
    renameTags: [rename("a", "b"), rename("python", "Python"), rename("c", "d")],
    addTags: ["x"],
    removeTags: ["r"],
  };

  it("spells each added tag and each to of another tag, not a change of case", () => {
    expect(tagsToSpell(change)).toEqual(["x", "b", "d"]);
  });

  it("puts each spelling in its place and keeps a tag the map does not name", () => {
    const spellings = new Map([
      ["x", "X"],
      ["d", "D"],
    ]);
    expect(inLibrarySpelling(change, spellings)).toEqual({
      renameTags: [rename("a", "b"), rename("python", "Python"), rename("c", "D")],
      addTags: ["X"],
      removeTags: ["r"],
    });
  });
});

describe("changesCase", () => {
  const python = rename("python", "Python");

  it("is true while one Book of the Selection spells the tag otherwise, among other tags", () => {
    expect(changesCase([book(1, ["x"]), book(2, ["y", "python"])], python)).toBe(true);
  });

  it("is false when every Book that carries the tag already spells it as to", () => {
    expect(changesCase([book(1, ["x"]), book(2, ["Python", "y"])], python)).toBe(false);
  });

  it("is false when no Book carries the tag", () => {
    expect(changesCase([book(1, ["y"])], python)).toBe(false);
  });
});

describe("caseRenameReach", () => {
  it("counts outside the Selection only the Books of it that carry the tag, among other tags", () => {
    const books = [book(1, ["python", "web"]), book(2, ["web"])];
    expect(caseRenameReach(books, rename("python", "Python"), 5)).toEqual({
      from: "python",
      to: "Python",
      bookCount: 5,
      outsideCount: 4,
    });
  });
});
