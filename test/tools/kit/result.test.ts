// The result builders (#120): a tool's outcome facts ride beside its ToolResult, out of band, so the
// tool call line gets them from the tool while the client receives exactly what it did before.
import { describe, expect, it } from "vitest";
import { outcomeOf, toolError, toolOk } from "../../../src/tools/kit/result.js";

describe("toolOk", () => {
  it("hands over the Library ID and Book ids it is given", () => {
    const result = toolOk("Book 7.", { bookId: 7 }, { libraryId: "My_Books", bookIds: [7] });
    expect(outcomeOf(result)).toEqual({ libraryId: "My_Books", bookIds: [7] });
  });

  it("puts nothing of them on the wire", () => {
    const result = toolOk("Book 7.", { bookId: 7 }, { libraryId: "My_Books", bookIds: [7] });
    expect(JSON.stringify(result)).toBe(
      '{"content":[{"type":"text","text":"Book 7."}],"structuredContent":{"bookId":7}}',
    );
  });

  it("hands over nothing when given nothing", () => {
    expect(outcomeOf(toolOk("Two Libraries.", {}))).toEqual({});
  });
});

describe("toolError", () => {
  it("hands over its own code with the facts it is given", () => {
    const result = toolError("book_not_found", "No Book 9.", { libraryId: "My_Books", bookIds: [9] });
    expect(outcomeOf(result)).toEqual({ errorCode: "book_not_found", libraryId: "My_Books", bookIds: [9] });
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
    expect(outcomeOf({ content: [{ type: "text", text: "[timeout] hand-made" }], isError: true })).toEqual({});
  });
});
