// Old server cases for the tag merge (ADR-0017), characterization of caelum29/calibre-mcp dfe9a8e
// src/domain/tag-ops.ts. The old module had no tests of its own: these are the merge cases of its
// tool tests (test/tools/bulk-update.tags-ops*.test.ts, #321), each asserted on mergeTags itself
// with the tag lists and counts the old tests expected in calibredb's arguments and the preview text.
import { describe, expect, it } from "vitest";
import { mergeTags } from "../../../src/domain/write/tag-ops.js";

describe("mergeTags (#321)", () => {
  it("should_append_an_added_tag_and_keep_the_existing_ones", () => {
    expect(mergeTags(["old", "x"], ["DDD"], [])).toEqual({ tags: ["old", "x", "DDD"], added: 1, removed: 0 });
  });

  it("should_merge_per_book", () => {
    expect([mergeTags(["a"], ["DDD"], []).tags, mergeTags(["b", "DDD"], ["DDD"], []).added]).toEqual([["a", "DDD"], 0]);
  });

  it("should_treat_removing_a_missing_tag_as_a_no_op", () => {
    expect(mergeTags(["old"], [], ["nope"])).toEqual({ tags: ["old"], added: 0, removed: 0 });
  });

  it("should_not_duplicate_an_existing_tag", () => {
    expect(mergeTags(["old"], ["old"], [])).toEqual({ tags: ["old"], added: 0, removed: 0 });
  });

  it("should_add_and_remove_in_one_call", () => {
    expect(mergeTags(["old", "x"], ["new"], ["x"])).toEqual({ tags: ["old", "new"], added: 1, removed: 1 });
  });

  it("should_let_remove_win_over_add_for_the_same_tag", () => {
    expect(mergeTags(["old"], ["X"], ["x"])).toEqual({ tags: ["old"], added: 0, removed: 0 });
  });

  it("should_show_the_merge_of_two_removed_tags", () => {
    expect(mergeTags(["old", "x", "y"], [], ["x", "y"])).toEqual({ tags: ["old"], added: 0, removed: 2 });
  });

  it("should_remove_Python_for_tags_remove_python", () => {
    expect(mergeTags(["Python", "Rust"], [], ["python"])).toEqual({ tags: ["Rust"], added: 0, removed: 1 });
  });

  it("should_keep_Python_for_tags_add_python", () => {
    expect(mergeTags(["Python"], ["python"], [])).toEqual({ tags: ["Python"], added: 0, removed: 0 });
  });

  it("should_use_the_spelling_it_is_given_for_an_added_tag", () => {
    expect(mergeTags(["old"], ["Python"], [])).toEqual({ tags: ["old", "Python"], added: 1, removed: 0 });
  });
});
