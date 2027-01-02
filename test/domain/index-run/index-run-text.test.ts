// What `index build` writes for each event, outcome and refusal. The lines of a whole run are in test/index-build.test.ts.
import { describe, expect, it } from "vitest";
import {
  describeLackOfRoom,
  describeRefusal,
  describeRefusedFlag,
  describeRun,
  describeRunEvent,
} from "../../../src/domain/index-run/index-run-text.js";
import type { BookFailure, IndexRunRefusal } from "../../../src/domain/index-run/index-run.js";

const COMMANDS = { download: "server models download", build: "server index build" };
const URL = "http://calibre";
const GOES_ON = "Every finished Book is kept. The same command goes on with the rest; with --again it starts over.";

describe("describeRunEvent", () => {
  it("counts the Books to index and those the Index holds", () => {
    const event = { kind: "started", libraryId: "L", selected: 9, waiting: 4, hints: [] } as const;
    expect(describeRunEvent({ ...event, hints: [] }, false)).toBe(
      "Library L: 4 Books to index, 5 already in the Index.",
    );
    expect(describeRunEvent({ ...event, hints: [] }, true)).toBe("Library L: 4 Books to make again.");
  });

  it("gives the Search hints of an expression that selects no Book", () => {
    const hints = ["Try tags:x."];
    expect(describeRunEvent({ kind: "started", libraryId: "L", selected: 0, waiting: 0, hints }, true)).toBe(
      "Library L: no Book is selected.\nTry tags:x.",
    );
  });

  it("names an indexed Book by its id, with its place and its Chunks", () => {
    expect(describeRunEvent({ kind: "indexed", bookId: 7, number: 2, of: 9, chunks: 41 }, false)).toBe(
      "2 of 9: Book 7, 41 Chunks",
    );
  });

  it("says on its line why an indexed Book has no Figures", () => {
    const figuresUnread = {
      code: "converter_missing",
      retryable: false,
      format: "pdf",
      converter: "pdfimages",
    } as const;
    const event = { kind: "indexed", bookId: 7, number: 2, of: 9, chunks: 41, figuresUnread } as const;
    expect(describeRunEvent(event, false)).toBe(
      "2 of 9: Book 7, 41 Chunks, without its Figures: reading its PDF needs pdfimages, which is not installed",
    );
  });

  it.each<[BookFailure, string]>([
    [{ code: "no_extractable_format", retryable: false, formats: ["ZIP"] }, "no Format with text"],
    [{ code: "no_text_layer", retryable: false, format: "pdf", reason: "a scan" }, "its PDF has no text layer"],
    [{ code: "file_encrypted", retryable: false, format: "epub" }, "its EPUB is encrypted or DRM-locked"],
    [
      { code: "file_corrupted", retryable: false, format: "epub", detail: "bad zip" },
      "its EPUB looks damaged (bad zip)",
    ],
    [
      { code: "extraction_failed", retryable: false, format: "epub", detail: "boom" },
      "its EPUB could not be converted (boom)",
    ],
    [
      { code: "conversion_timeout", retryable: true, format: "epub", seconds: 600 },
      "converting its EPUB took longer than 600 s",
    ],
    [{ code: "conversion_aborted", retryable: true, format: "epub" }, "converting its EPUB was stopped"],
    [
      { code: "converter_missing", retryable: false, format: "pdf", converter: "pdftotext" },
      "reading its PDF needs pdftotext, which is not installed",
    ],
    [{ code: "book_not_found", id: "7", libraryId: "L" }, "no longer in the Library"],
    [{ code: "format_not_found", bookId: 7, format: "pdf", formats: [] }, "no PDF"],
    [
      { code: "format_file_missing", retryable: false, url: URL, bookId: 7, format: "epub" },
      "the file of its EPUB is gone from the Library",
    ],
    [{ code: "models_missing", paths: ["/models/e5"] }, "These files of the search models are missing:\n  /models/e5"],
    [
      { code: "models_unusable", path: "/models/e5", reason: "no such input" },
      "The search model /models/e5 cannot be used: no such input.",
    ],
    [
      { code: "server_error", retryable: true, url: URL, status: 500 },
      "The Content Server at http://calibre answered HTTP 500. Try again in a moment.",
    ],
  ])("says why a Book is skipped: $code", (error, reason) => {
    expect(describeRunEvent({ kind: "skipped", bookId: 7, number: 2, of: 9, error }, false)).toBe(
      `2 of 9: Book 7 skipped: ${reason}`,
    );
  });
});

const scan = (format: string) => ({ code: "no_text_layer", retryable: false, format, reason: "" }) as const;

describe("describeRun", () => {
  it("lists the skipped Books by their reason", () => {
    const skipped = [
      { bookId: 3, error: scan("pdf") },
      { bookId: 5, error: scan("djvu") },
      { bookId: 9, error: scan("pdf") },
    ];
    expect(describeRun({ libraryId: "L", added: 1, skipped, remaining: 0 }, COMMANDS.build).split("\n")).toEqual([
      "1 Book added, 3 skipped, 0 remaining.",
      "  Books 3, 9: its PDF has no text layer",
      "  Book 5: its DJVU has no text layer",
    ]);
  });

  it("lists the Books that were added without their Figures too", () => {
    const missing = { code: "converter_missing", retryable: false, format: "pdf", converter: "pdfimages" } as const;
    const withoutFigures = [7, 12].map((bookId) => ({ bookId, error: missing }));
    const run = {
      libraryId: "L",
      added: 9,
      skipped: [{ bookId: 3, error: scan("pdf") }],
      withoutFigures,
      remaining: 0,
    };
    expect(describeRun(run, COMMANDS.build).split("\n")).toEqual([
      "9 Books added, 1 skipped, 0 remaining.",
      "  Book 3: its PDF has no text layer",
      "  Books 7, 12 added without Figures: reading its PDF needs pdfimages, which is not installed",
    ]);
  });

  it.each(["cancelled", "time_up"] as const)("says that a stopped run goes on later: %s", (code) => {
    const run = { libraryId: "L", added: 2, skipped: [], remaining: 7, stopped: { code } };
    expect(describeRun(run, COMMANDS.build).split("\n")).toEqual([
      "Stopped.",
      "2 Books added, 0 skipped, 7 remaining.",
      GOES_ON,
    ]);
  });

  it("says first why the Index takes no more", () => {
    const stopped = { code: "disk_full", folder: "/data" } as const;
    const text = describeRun({ libraryId: "L", added: 2, skipped: [], remaining: 7, stopped }, COMMANDS.build);
    expect(text).toMatch(/^The disk is full: \/data takes no more\./);
    expect(text).toContain("2 Books added, 0 skipped, 7 remaining.");
  });
});

describe("describeRefusal", () => {
  it.each<[string, IndexRunRefusal, string]>([
    [
      "no Library served",
      { code: "library_not_found", reason: "no_default", libraryId: null, known: [] },
      "The Content Server has no default Library: name one with --library. Library IDs: none.",
    ],
    [
      "a damaged model",
      { code: "models_unusable", path: "/models/x.onnx", reason: "it does not match its checksum" },
      "The search model /models/x.onnx cannot be used: it does not match its checksum.\n" +
        "Download the search models first:\n  server models download",
    ],
    [
      "a silent Content Server",
      { code: "unreachable", retryable: true, url: URL },
      "The Content Server at http://calibre is unreachable. Start Calibre (or calibre-server), check that CALIBRE_MCP_SERVER_URL points at it, then try again.",
    ],
  ])("names the next step for %s", (_what, error, text) => {
    expect(describeRefusal(error, COMMANDS)).toBe(text);
  });

  it.each<IndexRunRefusal>([
    { code: "index_missing", libraryId: "L" },
    { code: "index_incompatible", file: "/i.sqlite", what: "schema", found: "1", expected: "2" },
    { code: "index_damaged", file: "/i.sqlite", reason: "no" },
  ])("names the command that builds it for $code", (error) => {
    expect(describeRefusal(error, COMMANDS)).toContain(COMMANDS.build);
  });

  it("says that the disk is full before the first Book too", () => {
    expect(describeRefusal({ code: "disk_full", folder: "/data" }, COMMANDS)).toMatch(/^The disk is full: \/data/);
  });

  it("names who writes into the Index", () => {
    const writer = { holder: "index build (process 7)", since: 0, booksDone: 3, booksTotal: 9 };
    expect(describeRefusal({ code: "index_busy", file: "/i.sqlite", writer }, COMMANDS)).toContain(
      "index build (process 7)",
    );
  });
});

describe("the refusals before a run", () => {
  it("lists the flags after a wrong one", () => {
    expect(describeRefusedFlag({ reason: "no_value", flag: "--within" }).split("\n")).toEqual([
      "--within needs a value. Its flags are:",
      "  --library <id>           the Library, when the Content Server serves several",
      "  --within <expression>    only the Books this Calibre search finds",
      "  --again                  with --within: makes those Books again, also the ones the Index holds",
    ]);
  });

  it("gives both numbers of a full disk", () => {
    expect(describeLackOfRoom("/data", 1024 ** 3)).toBe(
      "Not enough room in /data: index build asks for 5.0 GiB of free space and 1.0 GiB are free.",
    );
  });
});
