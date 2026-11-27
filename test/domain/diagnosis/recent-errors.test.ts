// Recent errors (#71, ADR-0020): the per-process ring of Server fault groups keyed on tool, error
// code and Library ID, and which tool call results enter it.
import { describe, expect, it } from "vitest";
import {
  faultOf,
  recordFault,
  recordRejectedResult,
  type RecentErrorGroup,
} from "../../../src/domain/diagnosis/recent-errors.js";

const at = (minute: number): string => `2026-11-26T10:${String(minute).padStart(2, "0")}:00.000Z`;
const fault = (tool: string, minute: number, over: { errorCode?: string; libraryId?: string | null } = {}) => ({
  tool,
  errorCode: over.errorCode ?? "unreachable",
  libraryId: over.libraryId === undefined ? "L" : over.libraryId,
  at: at(minute),
});

describe("recordFault", () => {
  it("counts a repeat in its group, keeping firstAt, moving lastAt and the group to the front", () => {
    let groups: RecentErrorGroup[] = [];
    groups = recordFault(groups, fault("calibre_find_books", 1));
    groups = recordFault(groups, fault("calibre_get_book", 2));
    groups = recordFault(groups, fault("calibre_find_books", 3));
    expect(groups).toEqual([
      { tool: "calibre_find_books", errorCode: "unreachable", libraryId: "L", count: 2, firstAt: at(1), lastAt: at(3) },
      { tool: "calibre_get_book", errorCode: "unreachable", libraryId: "L", count: 1, firstAt: at(2), lastAt: at(2) },
    ]);
  });

  it("keys on tool, error code and Library ID", () => {
    let groups: RecentErrorGroup[] = [];
    groups = recordFault(groups, fault("t", 1, { libraryId: "A" }));
    groups = recordFault(groups, fault("t", 2, { libraryId: "B" }));
    groups = recordFault(groups, fault("t", 3, { errorCode: "timeout", libraryId: "A" }));
    groups = recordFault(groups, fault("t", 4, { libraryId: null }));
    expect(groups.map((g) => [g.errorCode, g.libraryId, g.count])).toEqual([
      ["unreachable", null, 1],
      ["timeout", "A", 1],
      ["unreachable", "B", 1],
      ["unreachable", "A", 1],
    ]);
  });

  it("keeps 20 groups: a 21st evicts the least recently seen", () => {
    let groups: RecentErrorGroup[] = [];
    for (let i = 0; i < 20; i += 1) groups = recordFault(groups, fault(`tool_${i}`, i));
    groups = recordFault(groups, fault("tool_0", 30)); // tool_1 is now the least recently seen
    groups = recordFault(groups, fault("tool_new", 31));
    expect(groups).toHaveLength(20);
    expect(groups.map((g) => g.tool)).not.toContain("tool_1");
    expect(groups.slice(0, 2).map((g) => g.tool)).toEqual(["tool_new", "tool_0"]);
  });
});

// #94 review: an evicted group that comes back starts over.
describe("recordFault, eviction and return", () => {
  it("lets an evicted group re-enter at the front with count 1 and its first and last time the repeat's", () => {
    let groups: RecentErrorGroup[] = [];
    for (let i = 0; i < 25; i += 1) groups = recordFault(groups, fault(`tool_${i}`, i));
    expect(groups.map((g) => g.tool)).not.toContain("tool_3");
    groups = recordFault(groups, fault("tool_3", 40));
    expect(groups).toHaveLength(20);
    expect(groups[0]).toEqual({
      tool: "tool_3",
      errorCode: "unreachable",
      libraryId: "L",
      count: 1,
      firstAt: at(40),
      lastAt: at(40),
    });
  });
});

describe("faultOf", () => {
  const now = at(5);

  it.each(["timeout", "unreachable", "server_error", "bad_response", "login_required", "login_refused", "internal"])(
    "admits the Server fault %s, with the result's Library ID",
    (errorCode) => {
      expect(faultOf("calibre_find_books", { isError: true, errorCode, libraryId: "L" }, now)).toEqual({
        tool: "calibre_find_books",
        errorCode,
        libraryId: "L",
        at: now,
      });
    },
  );

  it.each(["invalid_query", "library_not_found", "invalid_cursor", "book_not_found"])(
    "leaves out %s, which the model fixes itself",
    (errorCode) => {
      expect(faultOf("calibre_find_books", { isError: true, errorCode }, now)).toBeUndefined();
    },
  );

  it("leaves out a success", () => {
    expect(faultOf("calibre_get_book", { isError: false }, now)).toBeUndefined();
  });

  it("never takes the library argument: one Library is one group whatever name the call gave", () => {
    const named = { isError: true, errorCode: "timeout", libraryId: "My_Books", args: { library: "My Books" } };
    const byId = { isError: true, errorCode: "timeout", libraryId: "My_Books", args: { library: "My_Books" } };
    expect([faultOf("calibre_find_books", named, now), faultOf("calibre_find_books", byId, now)]).toEqual([
      { tool: "calibre_find_books", errorCode: "timeout", libraryId: "My_Books", at: now },
      { tool: "calibre_find_books", errorCode: "timeout", libraryId: "My_Books", at: now },
    ]);
  });

  it("records no Library, and never a Book id, when the call resolved none", () => {
    const record = { isError: true, errorCode: "unreachable", bookIds: [42], args: { library: "My_Books", id: 42 } };
    expect(faultOf("calibre_get_book", record, now)).toEqual({
      tool: "calibre_get_book",
      errorCode: "unreachable",
      libraryId: null,
      at: now,
    });
  });
});

describe("recordRejectedResult", () => {
  it("adds an internal group with no Library, whatever library argument the call gave", () => {
    const event = { tool: "calibre_get_book", rpcId: 3, path: "book", error: "bad", args: { library: "My Books" } };
    expect(recordRejectedResult([], event, new Date(at(7)))).toEqual([
      { tool: "calibre_get_book", errorCode: "internal", libraryId: null, count: 1, firstAt: at(7), lastAt: at(7) },
    ]);
  });
});
