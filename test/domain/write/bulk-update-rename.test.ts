// Domain seam (#245): the checks rename_tags passes before anything is read or written. A tag in a
// rename and in add_tags or remove_tags, or in two renames, is refused, as is a comma or an empty
// tag in a rename; a change of case only is a rename like any other, and its Confirmation binds it.
import { describe, expect, it } from "vitest";
import {
  canonicalChange,
  caseOnlyRenames,
  describeBulkUpdateInvalid,
  planBulkUpdate,
} from "../../../src/domain/write/bulk-update.js";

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

  it("takes a rename that changes only the case", () => {
    expect(planBulkUpdate({ ids: [1], renameTags: [rename("python", "Python")] }).ok).toBe(true);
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
    ["an empty to", { ids: [1], renameTags: [rename("a", " ")] }, { reason: "empty_tag_in_rename" }],
    ["an empty from", { ids: [1], renameTags: [rename("", "b")] }, { reason: "empty_tag_in_rename" }],
  ])("refuses %s with invalid_input", (_, call, error) => {
    expect(planBulkUpdate(call)).toEqual({ ok: false, error: { code: "invalid_input", ...error } });
  });
});

describe("caseOnlyRenames", () => {
  it("names the renames that change only the case of a tag", () => {
    const change = {
      renameTags: [rename("python", "Python"), rename("js", "JavaScript"), rename("same", "same")],
      addTags: [],
      removeTags: [],
    };
    expect(caseOnlyRenames(change)).toEqual([rename("python", "Python")]);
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

  it("names rename_tags as a change the call may pass", () => {
    expect(describeBulkUpdateInvalid({ code: "invalid_input", reason: "no_change" })).toContain("rename_tags");
  });
});
