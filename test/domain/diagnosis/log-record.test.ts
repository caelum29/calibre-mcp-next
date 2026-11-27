// Server log record values (ADR-0020): caps and truncation markers, the home directory as `~`,
// the level parser, and serialisation to one line with the fixed key order. The boundValue and
// parseLevel cases are the Old server's, kept as characterization (ADR-0017).
import { describe, expect, it } from "vitest";
import { boundValue, formatRecord, levelEnabled, parseLevel } from "../../../src/domain/diagnosis/log-record.js";

const HOME = "/Users/reader";
const LEVELS = ["debug", "info", "warn", "error"] as const;
const at = (min: "debug" | "warn") => LEVELS.filter((l) => levelEnabled(l, min));

describe("boundValue", () => {
  it("should_cap_long_strings_with_a_visible_marker", () => {
    expect(boundValue("x".repeat(600))).toMatch(/^x{512}…\(\+88 chars\)$/);
  });

  // Old case, changed on purpose: lint refuses the `as unknown[]` cast, so the marker is read off the array.
  it("should_cap_long_arrays_with_a_visible_marker", () => {
    const a = boundValue(Array.from({ length: 25 }, (_, i) => i));
    expect(Array.isArray(a) && a.at(-1)).toBe("…(+5 items)");
  });

  // Old case, changed on purpose: lint refuses the cast, so the fields are matched instead.
  it("should_flatten_errors_to_a_single_line_stack", () => {
    expect(boundValue(new Error("boom"))).toMatchObject({
      name: "Error",
      message: "boom",
      stack: expect.not.stringContaining("\n"),
    });
  });

  it("keeps 20 of 25 items and says how many were cut", () => {
    const a = boundValue(Array.from({ length: 25 }, (_, i) => i));
    expect(a).toEqual([...Array.from({ length: 20 }, (_, i) => i), "…(+5 items)"]);
  });

  it("keeps the message line and 6 frames of a stack", () => {
    const stack = ["Error: boom", ...Array.from({ length: 10 }, (_, i) => `    at f${i} (/srv/a.js:${i}:1)`)].join(
      "\n",
    );
    expect(boundValue({ stack })).toEqual({
      stack:
        "Error: boom | at f0 (/srv/a.js:0:1) | at f1 (/srv/a.js:1:1) | at f2 (/srv/a.js:2:1) | at f3 (/srv/a.js:3:1) | at f4 (/srv/a.js:4:1) | at f5 (/srv/a.js:5:1) | …",
    });
  });

  it("writes the home directory as ~, in values and in stacks", () => {
    const err = new Error(`no such file ${HOME}/Calibre Library/metadata.db`);
    err.stack = `Error: x\n    at open (${HOME}/src/a.js:1:1)`;
    expect(boundValue({ path: `${HOME}/Calibre Library`, err }, HOME)).toEqual({
      path: "~/Calibre Library",
      err: {
        name: "Error",
        message: "no such file ~/Calibre Library/metadata.db",
        stack: "Error: x | at open (~/src/a.js:1:1)",
      },
    });
  });

  // A home path is only a prefix match when a path boundary follows it: a sibling dir stays as is.
  it("writes home as ~ only at a path boundary", () => {
    const home = "/Users/a.b+c";
    expect(boundValue("/Users/a.b+cd/z", home)).toBe("/Users/a.b+cd/z");
    expect(boundValue("/Users/a.b+c/z", home)).toBe("~/z");
    expect(boundValue("cd /Users/a.b+c", home)).toBe("cd ~");
    expect(boundValue("'/Users/a.b+c' and /Users/a.b+cx", home)).toBe("'~' and /Users/a.b+cx");
  });

  it("drops undefined fields and writes a bigint as its digits", () => {
    expect(boundValue({ a: undefined, n: 12n })).toEqual({ n: "12" });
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

describe("levelEnabled", () => {
  it("lets a line through at or above the minimum level", () => {
    expect({ debug: at("debug"), warn: at("warn") }).toEqual({
      debug: ["debug", "info", "warn", "error"],
      warn: ["warn", "error"],
    });
  });
});

describe("formatRecord", () => {
  const base = { ts: "2026-11-26T16:09:45.000Z", lvl: "info" as const, msg: "listening on stdio", pid: 42 };

  it("writes the keys in the order ts lvl msg pid client tool call meta", () => {
    const line = formatRecord(
      { ...base, meta: { a: 1 }, call: "c1", tool: "calibre_status", client: "claude-ai" },
      HOME,
    );
    expect(line).toBe(
      '{"ts":"2026-11-26T16:09:45.000Z","lvl":"info","msg":"listening on stdio","pid":42,"client":"claude-ai","tool":"calibre_status","call":"c1","meta":{"a":1}}',
    );
  });

  it("leaves out client, tool, call and meta when not set, never writing null", () => {
    expect(formatRecord(base, HOME)).toBe(
      '{"ts":"2026-11-26T16:09:45.000Z","lvl":"info","msg":"listening on stdio","pid":42}',
    );
  });

  it("keeps a value with newlines and line separators on one line", () => {
    const line = formatRecord({ ...base, msg: "a\nb", meta: { q: 'x"}\n{"lvl":"error\u2028' } }, HOME);
    expect({ lines: line.split(/[\n\r\u2028\u2029]/).length, parsed: JSON.parse(line) }).toEqual({
      lines: 1,
      parsed: { ...base, msg: "a\nb", meta: { q: 'x"}\n{"lvl":"error\u2028' } },
    });
  });

  it("caps the message and meta strings and writes home as ~", () => {
    const parsed: unknown = JSON.parse(formatRecord({ ...base, msg: `${HOME}/x`, meta: { s: "y".repeat(600) } }, HOME));
    expect(parsed).toMatchObject({ msg: "~/x", meta: { s: `${"y".repeat(512)}…(+88 chars)` } });
  });
});
