import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  bodyBytes,
  bodyHash,
  isTextual,
  recordingName,
  SCRUBBED_LOOKUP_LOG,
  scrubLocalPaths,
  toRecording,
} from "./recording.js";

const FIXTURES = join(import.meta.dirname, "..", "fixtures", "content-server");
const MAX_LINE = 500;

/**
 * A JSON line holding one base64 data URL: a file sent inside a request body (set-fields `added_formats`
 * and `cover`, `/data-files/upload`, #489), which cannot be wrapped either.
 */
const DATA_URL_LINE = /^\s*"[^"]*": "data:[\w.+/-]+;base64,[\d+/=A-Za-z]*",?$/;

/** One message per line over the limit; base64 bodies and data URLs cannot be wrapped and are left alone. */
function longLineMessages(file: string, text: string): string[] {
  const recording: unknown = JSON.parse(text);
  if (typeof recording === "object" && recording !== null && "encoding" in recording) {
    if (recording.encoding === "base64") return [];
  }
  return text
    .split("\n")
    .flatMap((line, index) =>
      line.length > MAX_LINE && !DATA_URL_LINE.test(line)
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

  it("replaces the temp path of the copy a write session serves too", () => {
    const raw = '{"path": "/var/folders/ab/xyz/T/calibre-mcp-record-Ab12/test-library/A (8)/A.epub"}';
    expect(scrubLocalPaths(raw)).toBe('{"path": "/test-library/A (8)/A.epub"}');
  });

  // #457: the log quotes search pages in the machine's language; a blurb is one long line
  it("keeps a metadata lookup's log out and shortens each result's comments", () => {
    const long = `<p>${"x".repeat(300)}</p>`;
    const raw = JSON.stringify({ running: false, log: "Căutare Google", results: [{ title: "T", comments: long }] });
    const recording = toRecording({
      method: "POST",
      target: "/metadata-download/status/0/test-library",
      status: 200,
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: new TextEncoder().encode(raw),
    });
    expect("json" in recording && recording.json).toStrictEqual({
      running: false,
      log: SCRUBBED_LOOKUP_LOG,
      results: [{ title: "T", comments: `<p>${"x".repeat(197)}… (shortened by the recorder)` }],
    });
  });

  it("leaves no local path in a committed recording", () => {
    const files = readdirSync(FIXTURES).filter((file) => file.endsWith(".json"));
    const local = files.filter((file) => /calibre-mcp-record-/.test(readFileSync(join(FIXTURES, file), "utf8")));
    expect(local).toEqual([]);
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

  it("accepts a line that is one base64 data URL of a request body (#489)", () => {
    const upload = `{\n  "data_url": "data:application/octet-stream;base64,${"QUJD".repeat(200)}"\n}`;
    expect(longLineMessages("upload.json", upload)).toEqual([]);
  });

  it("still flags a long line that holds a data URL beside other text", () => {
    const mixed = `{\n  "text": "see data:image/png;base64,${"QUJD".repeat(200)} here"\n}`;
    expect(longLineMessages("mixed.json", mixed)).toHaveLength(1);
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

// ADR-0025: a recording answers one method, target and body hash. The digests below are sha-256 of
// the literal text in their comment, computed with `shasum -a 256`, not with the code under test.
const SHA_OF_A1_B2 = "43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777"; // {"a":1,"b":2}
const SHA_OF_ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"; // abc

describe("the request a recording answers", () => {
  it("keeps the name of a GET without a body, as the committed fixtures have it", () => {
    expect(recordingName("/ajax/library-info", { method: "GET" })).toBe("ajax-library-info-a7e065ff");
  });

  it("names a POST apart from a GET of its target and from the same POST with another body", () => {
    const target = "/cdb/set-fields/3/test-library";
    const probe = recordingName(target, { method: "POST", bodyHash: bodyHash({ json: { tags: ["probe"] } }) });
    const other = recordingName(target, { method: "POST", bodyHash: bodyHash({ json: { tags: ["x"] } }) });
    expect(probe).toMatch(/^post-cdb-set-fields-3-test-library-[0-9a-f]{8}$/);
    expect(new Set([probe, other, recordingName(target)]).size).toBe(3);
  });

  // #712: a byte-range GET of a Format, one file per range
  it("names a GET with a Range header after its range, apart from the same GET without one", () => {
    const target = "/get/PDF/10/test-library";
    const first = recordingName(target, { method: "GET", range: "bytes=0-1023" });
    const inside = recordingName(target, { method: "GET", range: "bytes=512-1023" });
    expect(first).toMatch(/^get-PDF-10-test-library-bytes-0-1023-[0-9a-f]{8}$/);
    expect(new Set([first, inside, recordingName(target)]).size).toBe(3);
  });

  it("keeps the Range header a recording answers", () => {
    const recording = toRecording({
      target: "/get/PDF/10/test-library",
      range: "bytes=0-3",
      status: 206,
      headers: { "content-type": "application/pdf" },
      body: new TextEncoder().encode("%PDF"),
    });
    expect(recording).toMatchObject({ target: "/get/PDF/10/test-library", range: "bytes=0-3", status: 206 });
  });

  it("hashes a JSON body as canonical JSON, with its keys sorted at every depth", () => {
    expect(bodyHash({ json: { b: 2, a: 1 } })).toBe(SHA_OF_A1_B2);
    const nested = { changes: { title: "t", tags: ["probe"] }, id: 3 };
    expect(bodyHash({ json: { id: 3, changes: { tags: ["probe"], title: "t" } } })).toBe(bodyHash({ json: nested }));
  });

  it("hashes a JSON body that holds null", () => {
    expect(bodyHash({ json: { b: null, a: [null] } })).toBe(bodyHash({ json: { a: [null], b: null } }));
  });

  it("names a POST without a body apart from a GET of its target", () => {
    const target = "/cdb/cmd/list/0";
    expect(recordingName(target, { method: "POST" })).toMatch(/^post-cdb-cmd-list-0-[0-9a-f]{8}$/);
  });

  it("leaves the method out of a GET recording even when it is named", () => {
    const recording = toRecording({
      method: "GET",
      target: "/x",
      status: 200,
      headers: { "content-type": "text/plain" },
      body: new TextEncoder().encode("ok"),
    });
    expect(Object.keys(recording)).toEqual(["target", "status", "headers", "encoding", "body"]);
  });

  it("keeps the order of array items in a JSON body", () => {
    expect(bodyHash({ json: { tags: ["a", "b"] } })).not.toBe(bodyHash({ json: { tags: ["b", "a"] } }));
  });

  it("hashes a file body as the sha-256 of its bytes, and a stored hash as itself", () => {
    expect(bodyHash({ bytes: new TextEncoder().encode("abc") })).toBe(SHA_OF_ABC);
    expect(bodyHash({ sha256: SHA_OF_ABC })).toBe(SHA_OF_ABC);
  });

  it("stores the method and the JSON body of a write, where a diff shows them", () => {
    const recording = toRecording({
      method: "POST",
      target: "/cdb/set-fields/3/test-library",
      requestBody: { json: { changes: { tags: ["probe"] } } },
      status: 200,
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode('{"3": {}}'),
    });
    expect(recording).toStrictEqual({
      method: "POST",
      target: "/cdb/set-fields/3/test-library",
      request: { json: { changes: { tags: ["probe"] } } },
      status: 200,
      headers: { "content-type": "application/json" },
      json: { "3": {} },
    });
  });

  it("stores a file body only as its sha-256, never its bytes", () => {
    const recording = toRecording({
      method: "POST",
      target: "/cdb/add-book/1/n/a.txt/test-library",
      requestBody: { bytes: new TextEncoder().encode("abc") },
      status: 200,
      headers: { "content-type": "application/json" },
      body: new TextEncoder().encode("{}"),
    });
    expect(recording.request).toStrictEqual({ sha256: SHA_OF_ABC });
    expect(JSON.stringify(recording)).not.toContain(Buffer.from("abc").toString("base64"));
  });
});
