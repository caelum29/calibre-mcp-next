// How `index build` reads its flags, and which it refuses.
import { describe, expect, it } from "vitest";
import { parseBuildArgs } from "../../../src/domain/index-run/build-args.js";

describe("parseBuildArgs", () => {
  it.each([
    [[], {}],
    [["--library", "My Books"], { library: "My Books" }],
    [["--library=My Books"], { library: "My Books" }],
    [["--within", 'tags:"a=b"'], { selection: { within: 'tags:"a=b"', again: false } }],
    [["--within=tags:x"], { selection: { within: "tags:x", again: false } }],
    [["--again", "--within", "id:7"], { selection: { within: "id:7", again: true } }],
    [
      ["--within", "not tags:x", "--again", "--library", "L"],
      { library: "L", selection: { within: "not tags:x", again: true } },
    ],
    // the last one counts, as in most commands
    [["--library", "A", "--library", "B"], { library: "B" }],
    [["--within", "-tags:x"], { selection: { within: "-tags:x", again: false } }],
  ])("reads %j", (args, value) => {
    expect(parseBuildArgs(args)).toEqual({ ok: true, value });
  });

  it.each([
    [["--all"], { reason: "unknown", argument: "--all" }],
    [["books"], { reason: "unknown", argument: "books" }],
    [["--again=yes"], { reason: "unknown", argument: "--again=yes" }],
    [["--libraryx", "A"], { reason: "unknown", argument: "--libraryx" }],
    [["--library"], { reason: "no_value", flag: "--library" }],
    [["--library="], { reason: "no_value", flag: "--library" }],
    [["--library", "--again"], { reason: "no_value", flag: "--library" }],
    // an empty expression is every Book: with --again it would make the whole Library again
    [["--within", " ", "--again"], { reason: "no_value", flag: "--within" }],
    [["--again"], { reason: "again_alone", library: undefined }],
    [["--again", "--library", "L"], { reason: "again_alone", library: "L" }],
  ])("refuses %j", (args, error) => {
    expect(parseBuildArgs(args)).toEqual({ ok: false, error });
  });
});
