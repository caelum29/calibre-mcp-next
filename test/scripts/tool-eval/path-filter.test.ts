// The `--changed-since` decision of the tool-selection eval (#25, #184): a change runs the paid eval
// when it changes the tools/list the model chooses from, or the eval itself, wherever in the code the
// change lives. Tool descriptions import text from src/domain/, so a path alone cannot tell.
import { describe, expect, it } from "vitest";
import type { CatalogTool } from "../../../scripts/lib/tool-eval/case.mjs";
import { changeNeedsEval, type Side } from "../../../scripts/lib/tool-eval/path-filter.mjs";

/** calibre_search_notes as tools/list shows it, with NOTES_LIMIT.max as its `limit` maximum. */
const searchNotes = (max: number): CatalogTool => ({
  name: "calibre_search_notes",
  description: "Search the Notes the human wrote on authors, series and tags.",
  inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: max } } },
  annotations: { readOnlyHint: true },
});

/** The tools/list each side serves; records which sides were read. */
function served(base: CatalogTool[], head: CatalogTool[]) {
  const read: Side[] = [];
  const toolsList = async (side: Side): Promise<CatalogTool[]> => {
    read.push(side);
    return side === "base" ? base : head;
  };
  return { read, toolsList };
}

describe("changeNeedsEval: the --changed-since decision", () => {
  it("runs the eval for a domain-only change that alters tools/list (NOTES_LIMIT.max)", async () => {
    const { toolsList } = served([searchNotes(50)], [searchNotes(80)]);

    expect(await changeNeedsEval({ files: ["src/domain/notes/note-text.ts"], toolsList })).toBe(true);
  });

  it("skips a use-case-only change that leaves tools/list as it was", async () => {
    const { toolsList } = served([searchNotes(50)], [searchNotes(50)]);

    expect(await changeNeedsEval({ files: ["src/app/search-notes.ts"], toolsList })).toBe(false);
  });

  it("skips a change to a tool's code that leaves tools/list as it was", async () => {
    const { toolsList } = served([searchNotes(50)], [searchNotes(50)]);

    expect(await changeNeedsEval({ files: ["src/tools/search-notes.tool.ts"], toolsList })).toBe(false);
  });

  it("compares the tools/list of the base with the head's", async () => {
    const { read, toolsList } = served([searchNotes(50)], [searchNotes(50)]);

    await changeNeedsEval({ files: ["src/domain/notes/note-text.ts"], toolsList });

    expect(read.toSorted()).toEqual(["base", "head"]);
  });

  it("runs the eval when a tool is added", async () => {
    const added = { ...searchNotes(50), name: "calibre_list_category_items" };
    const { toolsList } = served([searchNotes(50)], [searchNotes(50), added]);

    expect(await changeNeedsEval({ files: ["src/read.module.ts"], toolsList })).toBe(true);
  });

  it.each([[["docs/adr/0008-narrow-tools-for-host-tool-search.md", "README.md"]], [[]]])(
    "skips a change outside src/ without building either tools/list: %j",
    async (files) => {
      const { read, toolsList } = served([searchNotes(50)], [searchNotes(80)]);

      expect([await changeNeedsEval({ files, toolsList }), read]).toEqual([false, []]);
    },
  );

  // a dependency bump is run by hand: the base shares the head's node_modules, so neither side shows it
  it.each(["package.json", "pnpm-lock.yaml"])("skips a change to %s alone", async (path) => {
    const { read, toolsList } = served([searchNotes(50)], [searchNotes(50)]);

    expect([await changeNeedsEval({ files: [path], toolsList }), read]).toEqual([false, []]);
  });

  // the eval itself, and what the base shares with the head (node_modules) so a comparison cannot see it
  it.each([
    "eval/tool-selection/cases/notes.json",
    "scripts/lib/tool-eval/score.mts",
    "scripts/tool-eval.mts",
    "patches/@nestjs__mcp@0.0.5.patch",
  ])("runs the eval when %s changed, even with tools/list as it was", async (path) => {
    const { toolsList } = served([searchNotes(50)], [searchNotes(50)]);

    expect(await changeNeedsEval({ files: [path], toolsList })).toBe(true);
  });
});
