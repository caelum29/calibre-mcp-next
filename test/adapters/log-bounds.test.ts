// Characterization of the Old server's log value bounds (ADR-0017): its test/logging.test.ts
// cases for boundValue and parseLevel, unchanged.

import { describe, it, expect } from "vitest";
import { boundValue, parseLevel } from "../../src/adapters/log-bounds.js";

describe("boundValue", () => {
  it("should_cap_long_strings_with_a_visible_marker", () => {
    expect(boundValue("x".repeat(600))).toMatch(/^x{512}…\(\+88 chars\)$/);
  });

  it("should_cap_long_arrays_with_a_visible_marker", () => {
    const a = boundValue(Array.from({ length: 25 }, (_, i) => i)) as unknown[];
    expect(a.at(-1)).toBe("…(+5 items)");
  });

  it("should_flatten_errors_to_a_single_line_stack", () => {
    const e = boundValue(new Error("boom")) as { name: string; message: string; stack: string };
    expect({ name: e.name, message: e.message, multiline: e.stack.includes("\n") }).toEqual({
      name: "Error",
      message: "boom",
      multiline: false,
    });
  });
});

describe("parseLevel", () => {
  it("should_accept_known_levels_case_insensitively", () => {
    expect(parseLevel(" DEBUG ")).toBe("debug");
  });

  it("should_fall_back_to_info_for_unknown_or_missing", () => {
    expect([parseLevel("verbose"), parseLevel(undefined)]).toEqual(["info", "info"]);
  });
});
