// The `tool call` line's pure parts (ADR-0020): the arguments summary rule (no metadata text, query
// up to 512), what a result contributes (sizes, error code and text, Library ID, Book ids) and the
// level a call is logged at.
import { describe, expect, it } from "vitest";
import { summarizeArgs, summarizeResult, toolCallLevel } from "../../../src/domain/diagnosis/tool-call.js";

describe("summarizeArgs (ADR-0020 rule)", () => {
  it("keeps ids, numbers, booleans, null and the values of declared enum parameters verbatim", () => {
    const args = { id: "uuid:6f1e2a", library: "My_Books", limit: 20, fts: true, mode: "meta", cursor: null };
    expect(summarizeArgs(args, new Set(["mode"]))).toEqual(args);
  });

  // Review of #86: a short lowercase word is not an enum value unless the tool's schema says so.
  it("writes a short lowercase word under a parameter that is not a declared enum as its length", () => {
    expect(summarizeArgs({ author: "herbert", name: "scifi", title: "Dune" })).toEqual({
      author: "[text, 7 chars]",
      name: "[text, 5 chars]",
      title: "[text, 4 chars]",
    });
  });

  it("writes a metadata value as its length even when its key is declared an enum", () => {
    expect(summarizeArgs({ tags: ["sf"], mode: ["fts", "meta"] }, new Set(["tags", "mode"]))).toEqual({
      tags: ["[text, 2 chars]"],
      mode: ["fts", "meta"],
    });
  });

  it("keeps a top-level query verbatim up to 512 characters and writes a longer one as its length", () => {
    const q512 = "q".repeat(512);
    expect([summarizeArgs({ query: q512 }), summarizeArgs({ query: `${q512}x` })]).toEqual([
      { query: q512 },
      { query: "[text, 513 chars]" },
    ]);
  });

  it("writes every other string as its length, however short", () => {
    expect(summarizeArgs({ note: "Dune by Frank Herbert", path: "/x" })).toEqual({
      note: "[text, 21 chars]",
      path: "[text, 2 chars]",
    });
  });

  it("writes write-tool metadata values as lengths, even one-word ones", () => {
    expect(
      summarizeArgs({ id: 7, title: "dune", authors: ["Frank Herbert", "x"], tags: ["sf"], comments: "<p>Hi</p>" }),
    ).toEqual({
      id: 7,
      title: "[text, 4 chars]",
      authors: ["[text, 13 chars]", "[text, 1 chars]"],
      tags: ["[text, 2 chars]"],
      comments: "[text, 9 chars]",
    });
  });

  it("keeps id arrays verbatim and writes a nested object as its key names", () => {
    expect(summarizeArgs({ book_ids: [3, 5], fields: { title: "Dune", query: "x" } })).toEqual({
      book_ids: [3, 5],
      fields: { keys: ["title", "query"] },
    });
  });
});

describe("summarizeResult", () => {
  it("measures a success and names the Library and Books its tool handed over", () => {
    const sc = { libraryId: "My_Books", bookId: 42, format: "pdf" };
    const outcome = { libraryId: "My_Books", bookIds: [42] };
    expect(
      summarizeResult({ content: [{ type: "text", text: "12345" }], structuredContent: sc }, outcome),
    ).toStrictEqual({
      isError: false,
      textChars: 5,
      structuredChars: JSON.stringify(sc).length,
      libraryId: "My_Books",
      bookIds: [42],
    });
  });

  it("guesses no Library or Book from the shape of structuredContent", () => {
    const sc = { libraryId: "L", book: { id: 7 }, books: [{ id: 1 }, { id: 2 }] };
    expect(summarizeResult({ content: [{ type: "text", text: "" }], structuredContent: sc })).toStrictEqual({
      isError: false,
      textChars: 0,
      structuredChars: JSON.stringify(sc).length,
    });
  });

  it("keeps the Library and the Books of an input_required result, which has no content (#34)", () => {
    const question = { resultType: "input_required", inputRequests: {}, requestState: "tok" };
    expect(summarizeResult(question, { libraryId: "lib", bookIds: [3] })).toStrictEqual({
      isError: false,
      libraryId: "lib",
      bookIds: [3],
    });
  });

  it("leaves out an empty list of Book ids", () => {
    expect(summarizeResult({ content: [{ type: "text", text: "" }] }, { bookIds: [] })).toStrictEqual({
      isError: false,
      textChars: 0,
    });
  });

  it("takes an error's code from its tool and keeps the text up to 300 characters", () => {
    const text = `Calibre could not parse it: ${"r".repeat(300)}`;
    expect(
      summarizeResult({ content: [{ type: "text", text }], isError: true }, { errorCode: "invalid_query" }),
    ).toStrictEqual({
      isError: true,
      errorCode: "invalid_query",
      error: `${text.slice(0, 300)}…(+${text.length - 300} chars)`,
      textChars: text.length,
    });
  });

  it("reads no code off an error's text", () => {
    const result = { content: [{ type: "text", text: "[unreachable] The Content Server is down." }], isError: true };
    expect(summarizeResult(result).errorCode).toBeUndefined();
  });

  it("keeps an error with no text as an empty error", () => {
    expect(summarizeResult({ content: [], isError: true }, { errorCode: "internal" })).toStrictEqual({
      isError: true,
      errorCode: "internal",
      error: "",
      textChars: 0,
    });
  });

  it("reads a value that is not a tool result as a success with nothing to measure", () => {
    expect(summarizeResult("bare")).toStrictEqual({ isError: false });
  });
});

describe("toolCallLevel", () => {
  // the Book itself is the cause (ADR-0063): the model reads another Format
  it("logs a Format whose file is gone as the model's to fix, no Server fault (#960)", () => {
    expect(toolCallLevel({ isError: true, errorCode: "format_file_missing" })).toBe("warn");
  });

  it("logs model files that are not there as this machine's fault (#992)", () => {
    expect(toolCallLevel({ isError: true, errorCode: "models_missing" })).toBe("error");
  });

  it.each([
    [false, undefined, "info"],
    [true, "invalid_query", "warn"],
    [true, "book_not_found", "warn"],
    [true, "library_not_found", "warn"],
    [true, "invalid_cursor", "warn"],
    [true, "invalid_input", "warn"],
    [true, "conversion_aborted", "warn"],
    [true, undefined, "warn"],
    [true, "unreachable", "error"],
    [true, "timeout", "error"],
    [true, "server_error", "error"],
    [true, "bad_response", "error"],
    [true, "login_required", "error"],
    [true, "login_refused", "error"],
    [true, "fts_disabled", "error"],
    [true, "write_unconfirmed", "error"],
    [true, "write_access_denied", "error"],
    [true, "upload_too_large", "error"],
    [true, "internal", "error"],
  ] as const)("isError %s with code %s is %s", (isError, errorCode, level) => {
    expect(toolCallLevel({ isError, errorCode })).toBe(level);
  });
});
