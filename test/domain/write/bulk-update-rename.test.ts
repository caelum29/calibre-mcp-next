// Domain seam (#245): the checks rename_tags passes before anything is read or written. A tag in a
// rename and in add_tags or remove_tags, or in two renames, is refused, as is a comma or an empty
// tag in a rename; a change of case alone is refused and steers to calibre_rename_category_item
// (ADR-0039, #240), since Calibre would rename the tag on every Book.
import { describe, expect, it } from "vitest";
import { canonicalChange, describeBulkUpdateInvalid, planBulkUpdate } from "../../../src/domain/write/bulk-update.js";

const rename = (from: string, to: string) => ({ from, to });

/** The canonical form of a change of only these renames. */
const of = (renameTags: { from: string; to: string }[]) => canonicalChange({ renameTags, addTags: [], removeTags: [] });

describe("planBulkUpdate with rename_tags", () => {
  it("plans each rename with its tags trimmed, and no add or remove", () => {
    expect(planBulkUpdate({ ids: [1], renameTags: [rename(" js ", " JavaScript ")] })).toEqual({
      ok: true,
      value: { ids: [1], change: { renameTags: [rename("js", "JavaScript")], addTags: [], removeTags: [] } },
    });
  });

  it("takes a rename to the very same name, which changes nothing", () => {
    expect(planBulkUpdate({ ids: [1], renameTags: [rename("python", "python")] }).ok).toBe(true);
  });

  it.each<[string, Parameters<typeof planBulkUpdate>[0], object]>([
    [
      "a tag in a rename and in add_tags (example 3)",
      { ids: [1], renameTags: [rename("a", "b")], addTags: ["b"] },
      { reason: "tag_in_two_operations", tags: ["b"] },
    ],
    [
      "a tag in a rename and in remove_tags, in another case",
      { ids: [1], renameTags: [rename("a", "b")], removeTags: ["A"] },
      { reason: "tag_in_two_operations", tags: ["a"] },
    ],
    [
      "one from in two renames",
      { ids: [1], renameTags: [rename("a", "b"), rename("A", "c")] },
      { reason: "tag_in_two_operations", tags: ["a"] },
    ],
    [
      "one rename's to as another's from",
      { ids: [1], renameTags: [rename("a", "b"), rename("b", "c")] },
      { reason: "tag_in_two_operations", tags: ["b"] },
    ],
    [
      "a comma in from or to",
      { ids: [1], renameTags: [rename("a,b", "c"), rename("d", "e, f")] },
      { reason: "comma_in_tag", tags: ["a,b", "e, f"] },
    ],
    [
      "a tag named three times, once in the spelling first named",
      { ids: [1], renameTags: [rename("a", "b")], addTags: ["B"], removeTags: ["b"] },
      { reason: "tag_in_two_operations", tags: ["b"] },
    ],
    [
      "each rename that changes only the case",
      { ids: [1], renameTags: [rename("python", "Python"), rename("js", "JavaScript"), rename("ddd", "DDD")] },
      { reason: "case_only_rename", renames: [rename("python", "Python"), rename("ddd", "DDD")] },
    ],
    ["an empty to", { ids: [1], renameTags: [rename("a", " ")] }, { reason: "empty_tag_in_rename" }],
    ["an empty from", { ids: [1], renameTags: [rename("", "b")] }, { reason: "empty_tag_in_rename" }],
  ])("refuses %s with invalid_input", (_, call, error) => {
    expect(planBulkUpdate(call)).toEqual({ ok: false, error: { code: "invalid_input", ...error } });
  });
});

describe("canonicalChange with rename_tags", () => {
  it("tells renames apart, and is the same for the same renames in another order", () => {
    expect([
      of([rename("a", "b"), rename("c", "d")]) === of([rename("c", "d"), rename("a", "b")]),
      of([rename("a", "b")]) === of([rename("a", "B")]),
      of([rename("a", "b")]) === of([rename("b", "a")]),
    ]).toEqual([true, false, false]);
  });
});

describe("describeBulkUpdateInvalid for rename_tags", () => {
  it("names rename_tags, from and to for an empty tag in a rename", () => {
    const text = describeBulkUpdateInvalid({ code: "invalid_input", reason: "empty_tag_in_rename" });
    expect(
      ["rename_tags", "an empty from or to", "as its to", "remove_tags"].map((word) => text.includes(word)),
    ).toEqual([true, true, true, true]);
  });

  it("names rename_tags among the lists a tag may be in once", () => {
    const text = describeBulkUpdateInvalid({ code: "invalid_input", reason: "tag_in_two_operations", tags: ["b"] });
    expect(text).toContain("rename_tags");
  });

  it("names each change of case and the tool that makes it, without naming Books", () => {
    const text = describeBulkUpdateInvalid({
      code: "invalid_input",
      reason: "case_only_rename",
      renames: [rename("python", "Python"), rename("ddd", "DDD")],
    });
    expect(text).toBe(
      'These renames in rename_tags change only the case: "python" to "Python", "ddd" to "DDD". Calibre keeps one tag per name in any case, so that renames the tag on every Book. Use calibre_rename_category_item (field "tags") for it, and leave it out of rename_tags.',
    );
  });

  it("names rename_tags as a change the call may pass", () => {
    expect(describeBulkUpdateInvalid({ code: "invalid_input", reason: "no_change" })).toContain("rename_tags");
  });
});
