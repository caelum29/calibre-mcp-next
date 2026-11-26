import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { bodyBytes, isTextual, recordingName, scrubLocalPaths, toRecording } from "./recording.js";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "content-server");
const MAX_LINE = 500;

/** One message per line over the limit; base64 bodies cannot be wrapped and are left alone. */
function longLineMessages(file: string, text: string): string[] {
  const recording: unknown = JSON.parse(text);
  if (typeof recording === "object" && recording !== null && "encoding" in recording) {
    if (recording.encoding === "base64") return [];
  }
  return text
    .split("\n")
    .flatMap((line, index) =>
      line.length > MAX_LINE
        ? [
            `${file}:${index + 1} is ${line.length} characters (limit ${MAX_LINE}): fix the recorder, ` +
              `scripts/record-fixtures.ts and toRecording in test/fakes/recording.ts`,
          ]
        : [],
    );
}

const committed = (): { file: string; text: string }[] =>
  readdirSync(FIXTURES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => ({ file, text: readFileSync(join(FIXTURES, file), "utf8") }));

describe("recording format", () => {
  it("names a recording from its target and keeps near-identical targets apart", () => {
    const a = recordingName("/ajax/search/test-library?query=tags%3Aa");
    const b = recordingName("/ajax/search/test-library?query=tags%3Ab");
    expect(a).toMatch(/^ajax-search-test-library-query-tags-3Aa-[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
  });

  it("stores a JSON body parsed, with local paths scrubbed, and replays it as equivalent JSON", () => {
    const raw = '{\n  "title": "é",\n  "path": "/Users/someone/repo/assets/test-library/A (8)/A.epub"\n}';
    const recording = toRecording({
      target: "/x",
      status: 200,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        date: "now",
        "content-encoding": "gzip",
        server: "calibre 9.19.0",
      },
      body: new TextEncoder().encode(raw),
    });
    expect(recording).toStrictEqual({
      target: "/x",
      status: 200,
      headers: { "content-type": "application/json; charset=UTF-8", server: "calibre 9.19.0" },
      json: { title: "é", path: "/test-library/A (8)/A.epub" },
    });
    expect(bodyBytes(recording).toString("utf8")).toBe('{"title":"é","path":"/test-library/A (8)/A.epub"}');
  });

  it("keeps other text as a utf8 body, even when it looks like JSON", () => {
    const recording = toRecording({
      target: "/x",
      status: 404,
      headers: { "content-type": "text/plain; charset=UTF-8" },
      body: new TextEncoder().encode('{ "not": "parsed" }'),
    });
    expect(recording).toStrictEqual({
      target: "/x",
      status: 404,
      headers: { "content-type": "text/plain; charset=UTF-8" },
      encoding: "utf8",
      body: '{ "not": "parsed" }',
    });
    expect(bodyBytes(recording).toString("utf8")).toBe('{ "not": "parsed" }');
  });

  it("stores a cover as base64 and round-trips it", () => {
    const body = Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0x80]);
    const recording = toRecording({
      target: "/get/thumb/1",
      status: 200,
      headers: { "content-type": "image/jpeg" },
      body,
    });
    expect(recording.encoding).toBe("base64");
    expect(bodyBytes(recording)).toEqual(Buffer.from(body));
  });

  it("treats a missing content type as text (an empty 401 body)", () => {
    expect(isTextual(undefined)).toBe(true);
    expect(isTextual("image/jpeg")).toBe(false);
  });

  it("replaces the machine-specific Test library path with a neutral one", () => {
    const raw = '{"path": "/Users/someone/code/repo/assets/test-library/Jane Austen/Pride (8)/Pride.epub"}';
    expect(scrubLocalPaths(raw)).toBe('{"path": "/test-library/Jane Austen/Pride (8)/Pride.epub"}');
    expect(scrubLocalPaths("no paths here")).toBe("no paths here");
  });
});

describe("recording line length", () => {
  it("names the file, the line and the recorder when a recording has a long line", () => {
    const text = `{\n"body": "${"x".repeat(491)}"\n}`;
    expect(longLineMessages("long.json", text)).toEqual([
      "long.json:2 is 501 characters (limit 500): fix the recorder, " +
        "scripts/record-fixtures.ts and toRecording in test/fakes/recording.ts",
    ]);
  });

  it("accepts a line of 500 characters and any base64 recording", () => {
    expect(longLineMessages("at-limit.json", `{\n"body": "${"x".repeat(490)}"\n}`)).toEqual([]);
    const cover = `{\n"encoding": "base64",\n"body": "${"A".repeat(900)}"\n}`;
    expect(longLineMessages("cover.json", cover)).toEqual([]);
  });

  it("holds for every committed recording", () => {
    expect(committed().flatMap(({ file, text }) => longLineMessages(file, text))).toEqual([]);
  });

  it("stores every committed JSON response as `json`, not as a body string", () => {
    const Stored = z.looseObject({ headers: z.record(z.string(), z.string()) });
    const unparsed = committed().filter(({ text }) => {
      const recording = Stored.parse(JSON.parse(text));
      const isJson = recording.headers["content-type"]?.startsWith("application/json") ?? false;
      return isJson && (!("json" in recording) || "body" in recording);
    });
    expect(unparsed.map(({ file }) => file)).toEqual([]);
  });
});
