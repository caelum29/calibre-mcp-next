// The live model's response parsing (#326): a recorded Messages API response with a tool search
// becomes a turn with the search's query and the tool names that came back, next to the client calls.
// No API call is made here. The fixture is a deferred Haiku 5.5 response of 2026-12-02, thinking
// blocks dropped (request: "Show the passages I highlighted in book 12").
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { turnOf } from "../../../scripts/lib/tool-eval/anthropic-model.mjs";

const FIXTURES = join(import.meta.dirname, "..", "..", "fixtures", "tool-eval");

/** The recorded response, its content blocks replaced by `pick` of them. */
function recorded(pick: (blocks: Anthropic.ContentBlock[]) => Anthropic.ContentBlock[] = (b) => b): Anthropic.Message {
  const message: Anthropic.Message = JSON.parse(readFileSync(join(FIXTURES, "deferred-search.json"), "utf8"));
  return { ...message, content: pick(message.content) };
}

const SEARCH = {
  query: "Calibre highlights annotations of a book",
  tools: [
    "calibre_find_books",
    "calibre_search_full_text",
    "calibre_remove_category_item",
    "calibre_open_book",
    "calibre_list_libraries",
  ],
  callsBefore: 0,
};

describe("turnOf, from recorded API responses", () => {
  it("reads the tool search's query and the tools that came back, next to the client call", () => {
    const turn = turnOf([recorded()]);

    expect(turn.searches).toEqual([SEARCH]);
    expect(turn.calls).toEqual([
      { id: "toolu_01QKpHF4pZgW6M1RzhZ7MwrZ", tool: "calibre_get_book", arguments: { book_id: "12" } },
    ]);
    expect(turn.usage).toEqual({ inputTokens: 8251, outputTokens: 596, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it("has no searches when the model only called a tool", () => {
    expect(turnOf([recorded((blocks) => blocks.filter((b) => b.type === "tool_use"))]).searches).toEqual([]);
  });

  it("pairs a search with a result that came after a pause, and adds both responses' tokens", () => {
    const turn = turnOf([recorded((blocks) => blocks.slice(0, 1)), recorded((blocks) => blocks.slice(1))]);

    expect(turn.searches).toEqual([SEARCH]);
    expect(turn.usage.inputTokens).toBe(16_502);
  });

  it("counts the client calls before a search", () => {
    const callFirst = recorded((blocks) => [...blocks.slice(2), ...blocks.slice(0, 2)]);

    expect(turnOf([callFirst]).searches).toEqual([{ ...SEARCH, callsBefore: 1 }]);
  });

  it("marks a search with no result yet, and gives the result to the turn that brings it", () => {
    const [first, second] = ["late-result-turn-1.json", "late-result-turn-2.json"].map((file) => {
      const message: Anthropic.Message = JSON.parse(readFileSync(join(FIXTURES, file), "utf8"));
      return message;
    });
    if (first === undefined || second === undefined) throw new Error("two fixtures expected");

    expect(turnOf([first]).searches).toEqual([
      {
        query: "add tag to books calibre write",
        tools: [],
        callsBefore: 0,
        pending: "srvtoolu_01UDmVDaUjHpCDYgJZpuTis7",
      },
    ]);
    expect(turnOf([second])).toMatchObject({
      searches: [],
      lateResults: [
        {
          id: "srvtoolu_01UDmVDaUjHpCDYgJZpuTis7",
          tools: [
            "calibre_update_books",
            "calibre_add_books",
            "calibre_status",
            "calibre_update_book",
            "calibre_rename_category_item",
          ],
        },
      ],
    });
  });

  it("gives a failed search no tools and the API's error code", () => {
    const failed = recorded((blocks) =>
      blocks.map((block) =>
        block.type === "tool_search_tool_result"
          ? {
              ...block,
              content: { type: "tool_search_tool_result_error", error_code: "unavailable", error_message: null },
            }
          : block,
      ),
    );

    expect(turnOf([failed]).searches).toEqual([{ ...SEARCH, tools: [], error: "unavailable" }]);
  });
});
