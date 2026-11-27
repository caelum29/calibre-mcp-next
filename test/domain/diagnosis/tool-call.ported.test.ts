// Old server cases for the tool call arguments summary and traceparent parsing, ported unchanged
// from caelum29/calibre-mcp dfe9a8e test/call-log.test.ts (ADR-0017); the withCallLog,
// summarizeArgv and redactArgvEchoes cases stay behind with the code they test. They still
// hold under ADR-0020's summary rule.

import { describe, it, expect } from "vitest";
import { parseTraceparent, summarizeArgs } from "../../../src/domain/diagnosis/tool-call.js";

describe("summarizeArgs", () => {
  it("should_drop_long_free_text_cap_arrays_and_reduce_objects_to_keys", () => {
    expect(
      summarizeArgs({
        comments: "x".repeat(200),
        ids: Array.from({ length: 12 }, (_, i) => i),
        fields: { title: "T", tags: ["a"] },
        apply: true,
        cursor: undefined,
      }),
    ).toEqual({
      comments: "[text, 200 chars]",
      ids: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, "…(+2 items)"],
      fields: { keys: ["title", "tags"] },
      apply: true,
    });
  });

  it("should_return_undefined_for_empty_or_non_object_args", () => {
    expect([summarizeArgs({}), summarizeArgs(undefined), summarizeArgs([1])]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("parseTraceparent — #325 W3C versioning", () => {
  const TID = "4bf92f3577b34da6a3ce929d0e0e4736";
  const PID = "00f067aa0ba902b7";
  const OK = { traceId: TID, parentSpanId: PID };

  it.each([
    // §3.2.4: a higher version is parsed by its known fields; anything after a dash is ignored
    ["a higher version with trailing fields", `01-${TID}-${PID}-01-future-field`, OK],
    ["a higher version with no trailing fields", `01-${TID}-${PID}-01`, OK],
    ["the highest legal version", `fe-${TID}-${PID}-00-x`, OK],
    ["version 00", `00-${TID}-${PID}-01`, OK],
    ["surrounding whitespace (header OWS)", `  00-${TID}-${PID}-01 `, OK],
  ])("should_parse_%s", (_name, tp, expected) => {
    expect(parseTraceparent(tp)).toEqual(expected);
  });

  it.each([
    // §3.2.2.1: version ff is forbidden
    ["version ff", `ff-${TID}-${PID}-01`],
    // §3.2.2.2: version 00 is exactly the three fields
    ["version 00 with trailing fields", `00-${TID}-${PID}-01-extra`],
    // §3.2.4: the flags must be followed by end of string or a dash
    ["a higher version whose flags run on", `01-${TID}-${PID}-01x`],
    // §3.2.4: shorter than 55 chars is not parsed
    ["a higher version shorter than 55 chars", `01-${TID}-${PID}-0`],
    // §3.2.2: every field is lowercase hex (HEXDIGLC)
    ["an uppercase trace-id", `00-${TID.toUpperCase()}-${PID}-01`],
    ["an uppercase parent-id", `00-${TID}-${PID.toUpperCase()}-01`],
    ["a non-hex version", `0g-${TID}-${PID}-01`],
    // §3.2.2.3 / §3.2.2.4: all-zero ids are invalid
    ["an all-zero trace-id", `01-${"0".repeat(32)}-${PID}-01`],
    ["an all-zero parent-id", `01-${TID}-${"0".repeat(16)}-01`],
  ])("should_reject_%s", (_name, tp) => {
    expect(parseTraceparent(tp)).toEqual({});
  });
});
