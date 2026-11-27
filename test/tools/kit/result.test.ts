// The result builders (#120): a tool's outcome facts ride beside its ToolResult, out of band, so the
// tool call line gets them from the tool while the client receives exactly what it did before.
import { describe, expect, it } from "vitest";
import { failedLibraryId, outcomeOf, toolError, toolOk } from "../../../src/tools/kit/result.js";

describe("toolOk", () => {
  it("hands over the Library ID and Book ids it is given", () => {
    const result = toolOk("Book 7.", { bookId: 7 }, { libraryId: "My_Books", bookIds: [7] });
    expect(outcomeOf(result)).toStrictEqual({ libraryId: "My_Books", bookIds: [7] });
  });

  it("puts nothing of them on the wire", () => {
    const result = toolOk("Book 7.", { bookId: 7 }, { libraryId: "My_Books", bookIds: [7] });
    expect(JSON.stringify(result)).toBe(
      '{"content":[{"type":"text","text":"Book 7."}],"structuredContent":{"bookId":7}}',
    );
  });

  it("hands over nothing when given nothing", () => {
    expect(outcomeOf(toolOk("Two Libraries.", {}))).toStrictEqual({});
  });
});

describe("toolError", () => {
  it("hands over its own code with the facts it is given", () => {
    const result = toolError("book_not_found", "No Book 9.", { libraryId: "My_Books", bookIds: [9] });
    expect(outcomeOf(result)).toStrictEqual({ errorCode: "book_not_found", libraryId: "My_Books", bookIds: [9] });
  });

  it("puts nothing of them on the wire", () => {
    const result = toolError("book_not_found", "No Book 9.", { libraryId: "My_Books", bookIds: [9] });
    expect(JSON.stringify(result)).toBe(
      '{"content":[{"type":"text","text":"[book_not_found] No Book 9."}],"isError":true}',
    );
  });
});

describe("outcomeOf", () => {
  it("knows nothing of a result no builder made", () => {
    expect(outcomeOf({ content: [{ type: "text", text: "[timeout] hand-made" }], isError: true })).toStrictEqual({});
  });
});

describe("failedLibraryId", () => {
  it("takes the Library ID a failure carries over the Cursor's", () => {
    expect(failedLibraryId({ code: "book_not_found", libraryId: "My_Books" }, "Work")).toBe("My_Books");
  });

  it("falls back on the Cursor's Library ID when the failure carries none", () => {
    expect(failedLibraryId({ code: "unreachable" }, "Work")).toBe("Work");
  });

  it("never takes what a library_not_found was asked for, nor its Cursor's", () => {
    expect(failedLibraryId({ code: "library_not_found", libraryId: "My Books" }, "Work")).toBeUndefined();
  });

  it("never takes the Library of a Cursor the call refused", () => {
    expect(failedLibraryId({ code: "invalid_cursor" }, "Work")).toBeUndefined();
  });

  it("reads a null Library ID as none", () => {
    expect(failedLibraryId({ code: "unreachable", libraryId: null }, "Work")).toBe("Work");
  });
});
