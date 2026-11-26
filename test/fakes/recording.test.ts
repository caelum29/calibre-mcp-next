import { describe, expect, it } from "vitest";
import { bodyBytes, isTextual, recordingName, scrubLocalPaths, toRecording } from "./recording.js";

describe("recording format", () => {
  it("names a recording from its target and keeps near-identical targets apart", () => {
    const a = recordingName("/ajax/search/test-library?query=tags%3Aa");
    const b = recordingName("/ajax/search/test-library?query=tags%3Ab");
    expect(a).toMatch(/^ajax-search-test-library-query-tags-3Aa-[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
  });

  it("stores text readable, drops the date and content-encoding headers and round-trips the bytes", () => {
    const body = new TextEncoder().encode('{"a":"é"}');
    const recording = toRecording({
      target: "/x",
      status: 200,
      headers: {
        "content-type": "application/json; charset=UTF-8",
        date: "now",
        "content-encoding": "gzip",
        server: "calibre 9.19.0",
      },
      body,
    });
    expect(recording.encoding).toBe("utf8");
    expect(recording.headers).toEqual({ "content-type": "application/json; charset=UTF-8", server: "calibre 9.19.0" });
    expect(bodyBytes(recording)).toEqual(Buffer.from(body));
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
