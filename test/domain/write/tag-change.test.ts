// Domain seam (#243): the tag change of one Book of a Selection. It names the tags it added (in
// the spelling given, which the use-case has already mapped to the Library's) and the tags it
// removed (in the Book's spelling), so a Preview can show the diff and skip unchanged Books.
import { describe, expect, it } from "vitest";
import { changeTags, mergeTags } from "../../../src/domain/write/tag-ops.js";

describe("mergeTags names what it added and removed", () => {
  it("adds to-check to a Book with Python, and to a Book with no tags", () => {
    expect([mergeTags(["Python"], ["to-check"], []), mergeTags([], ["to-check"], [])]).toEqual([
      { tags: ["Python", "to-check"], added: ["to-check"], removed: [] },
      { tags: ["to-check"], added: ["to-check"], removed: [] },
    ]);
  });

  it("changes nothing on a Book that already has to-check", () => {
    expect(mergeTags(["Python", "to-check"], ["to-check"], [])).toEqual({
      tags: ["Python", "to-check"],
      added: [],
      removed: [],
    });
  });

  it("removes unread in the Book's spelling, keeping the other tags in their order", () => {
    expect(mergeTags(["b", "Unread", "a"], ["new"], ["unread"])).toEqual({
      tags: ["b", "a", "new"],
      added: ["new"],
      removed: ["Unread"],
    });
  });
});

/** A change of only these renames. */
const only = (renameTags: { from: string; to: string }[]) => ({ renameTags, addTags: [], removeTags: [] });

// Domain seam (#245): renames applied in place, then remove_tags, then add_tags, compared
// case-insensitively. A Book already carrying the rename's `to` drops `from` and keeps `to` once.
describe("changeTags renames a tag inside the Book", () => {
  const js = [{ from: "js", to: "JavaScript" }];

  it("renames js to JavaScript in place on [js, web] (example 1, Book 1)", () => {
    expect(changeTags(["js", "web"], only(js))).toEqual({
      tags: ["JavaScript", "web"],
      added: ["JavaScript"],
      removed: ["js"],
    });
  });

  it("drops js and keeps JavaScript once on [JavaScript, js] (example 1, Book 2)", () => {
    expect([changeTags(["JavaScript", "js"], only(js)), changeTags(["js", "JavaScript"], only(js))]).toEqual([
      { tags: ["JavaScript"], added: [], removed: ["js"] },
      { tags: ["JavaScript"], added: [], removed: ["js"] },
    ]);
  });

  it("leaves [web] as it is (example 1, Book 3)", () => {
    expect(changeTags(["web"], only(js))).toEqual({ tags: ["web"], added: [], removed: [] });
  });

  it("matches from in any case, and keeps a Book that already has another case of to", () => {
    expect([changeTags(["JS"], only(js)), changeTags(["js", "javascript"], only(js))]).toEqual([
      { tags: ["JavaScript"], added: ["JavaScript"], removed: ["JS"] },
      { tags: ["javascript"], added: [], removed: ["js"] },
    ]);
  });

  it("changes only the case of python to Python, and leaves a Book already spelled Python", () => {
    const rename = only([{ from: "python", to: "Python" }]);
    expect([changeTags(["a", "python"], rename), changeTags(["Python"], rename)]).toEqual([
      { tags: ["a", "Python"], added: ["Python"], removed: ["python"] },
      { tags: ["Python"], added: [], removed: [] },
    ]);
  });

  it("applies the renames first, then remove_tags, then add_tags", () => {
    const change = { renameTags: [{ from: "a", to: "c" }], removeTags: ["b"], addTags: ["d"] };
    expect(changeTags(["a", "b"], change)).toEqual({ tags: ["c", "d"], added: ["c", "d"], removed: ["a", "b"] });
  });

  it("applies two renames on one Book, each in its place", () => {
    const change = only([
      { from: "a", to: "x" },
      { from: "b", to: "y" },
    ]);
    expect(changeTags(["b", "m", "a"], change).tags).toEqual(["y", "m", "x"]);
  });
});
