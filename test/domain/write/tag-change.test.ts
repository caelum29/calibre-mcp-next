// Domain seam (#243): the tag change of one Book of a Selection. It names the tags it added (in
// the spelling given, which the use-case has already mapped to the Library's) and the tags it
// removed (in the Book's spelling), so a Preview can show the diff and skip unchanged Books.
import { describe, expect, it } from "vitest";
import { mergeTags } from "../../../src/domain/write/tag-ops.js";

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
