// The tool identity check (#178) over the shipped catalog, with the Write gate on so every tool is
// served, and over fixture tools that break each link it checks.
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { CURSOR_KINDS } from "../../src/domain/kernel/cursor.js";
import { EMPTY_TOOLSETS } from "../../src/domain/kernel/toolset.js";
import { curationToolProviders, toolProviders, writeToolProviders } from "../../src/tools/pipeline/registry.js";
import { connectStdio, fakeSettings, type Connected } from "../helpers.js";
import { toolIdentityGaps, toolsetMembers, type ToolClass } from "./tool-identity.js";
import { emptyToolsetGaps } from "./tool-identity.js";

const open: Connected[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

const SHIPPED: readonly ToolClass[] = [...toolProviders, ...curationToolProviders, ...writeToolProviders];

async function served(extra: Parameters<typeof connectStdio>[1] = []) {
  const connected = await connectStdio({ pin: "2026-07-28" }, extra, {
    settings: { ...fakeSettings, writeEnabled: true },
  });
  open.push(connected);
  return (await connected.client.listTools()).tools;
}

@Injectable()
class NoToolsetTool {
  @Tool({ name: "calibre_fixture_no_toolset", description: "Fixture." })
  run(): string {
    return "fixture";
  }
}

@Injectable()
class UnservedTool {
  static readonly toolset = "reading";

  @Tool({ name: "calibre_fixture_unserved", description: "Fixture." })
  run(): string {
    return "fixture";
  }
}

@Injectable()
class PagedTool {
  static readonly toolset = "reading";

  @Tool({
    name: "calibre_fixture_paged",
    description: "Fixture.",
    inputSchema: z.object({ cursor: z.string().optional().describe("The next page.") }),
  })
  run(): string {
    return "fixture";
  }
}

describe("the shipped catalog's tool identity", () => {
  it("has no gap: every tool declares a Toolset, and every CursorKind and member is a served tool", async () => {
    expect(toolIdentityGaps({ classes: SHIPPED, listed: await served(), cursorKinds: CURSOR_KINDS })).toEqual([]);
  });

  it("puts each tool in the Toolset the ticket names", () => {
    expect(toolsetMembers(SHIPPED)).toEqual({
      core: [
        "calibre_status",
        "calibre_list_libraries",
        "calibre_find_books",
        "calibre_get_book",
        "calibre_read_book",
        "calibre_cover_board",
        "calibre_book_card",
        "calibre_open_book",
      ],
      reading: ["calibre_search_full_text", "calibre_search_in_book", "calibre_get_book_outline"],
      reader: ["calibre_show_book", "calibre_reader_bytes", "calibre_reader"],
      browse: ["calibre_list_category_items"],
      annotations: ["calibre_search_annotations", "calibre_search_notes"],
      curation: ["calibre_check_metadata", "calibre_find_isbn", "calibre_lookup_metadata", "calibre_find_duplicates"],
      write: [
        "calibre_add_books",
        "calibre_remove_books",
        "calibre_merge_books",
        "calibre_rename_category_item",
        "calibre_remove_category_item",
        "calibre_manage_saved_searches",
        "calibre_manage_virtual_libraries",
        "calibre_update_books",
        "calibre_update_book",
      ],
    });
  });
});

describe("the tool identity check over fixture tools", () => {
  it("fails a served tool whose class declares no Toolset", async () => {
    const gaps = toolIdentityGaps({
      classes: [...SHIPPED, NoToolsetTool],
      listed: await served([NoToolsetTool]),
      cursorKinds: CURSOR_KINDS,
    });
    expect(gaps).toEqual(["calibre_fixture_no_toolset: declares no Toolset"]);
  });

  it("fails a served tool no tool class declares", async () => {
    const gaps = toolIdentityGaps({
      classes: SHIPPED,
      listed: await served([NoToolsetTool]),
      cursorKinds: CURSOR_KINDS,
    });
    expect(gaps).toEqual(["calibre_fixture_no_toolset: declares no Toolset"]);
  });

  it("fails a Toolset member that is not a served tool", async () => {
    const gaps = toolIdentityGaps({
      classes: [...SHIPPED, UnservedTool],
      listed: await served(),
      cursorKinds: CURSOR_KINDS,
    });
    expect(gaps).toEqual(["calibre_fixture_unserved: in Toolset reading but not a registered tool"]);
  });

  it("fails a CursorKind that is not a served tool", async () => {
    const gaps = toolIdentityGaps({
      classes: SHIPPED,
      listed: await served(),
      cursorKinds: [...CURSOR_KINDS, "calibre_find_book"],
    });
    expect(gaps).toEqual(["CURSOR_KINDS: calibre_find_book is not a registered tool"]);
  });

  it("fails a tool with a cursor input but no CursorKind", async () => {
    const gaps = toolIdentityGaps({
      classes: [...SHIPPED, PagedTool],
      listed: await served([PagedTool]),
      cursorKinds: CURSOR_KINDS,
    });
    expect(gaps).toEqual(["calibre_fixture_paged: has a cursor input but no CursorKind"]);
  });
});

@Injectable()
class TrashTool {
  static readonly toolset = "trash";

  @Tool({ name: "calibre_fixture_trash", description: "Fixture." })
  run(): string {
    return "fixture";
  }
}

// calibre_status marks the Toolsets of EMPTY_TOOLSETS as having no tools yet (decided by Artem on 2026-12-08)
describe("the empty Toolsets", () => {
  it("are exactly the Toolsets no shipped tool declares", () => {
    expect(emptyToolsetGaps(SHIPPED, EMPTY_TOOLSETS)).toEqual([]);
  });

  it("fail a Toolset marked empty that a tool declares", () => {
    expect(emptyToolsetGaps([...SHIPPED, TrashTool], EMPTY_TOOLSETS)).toEqual([
      "trash: in EMPTY_TOOLSETS but holds calibre_fixture_trash",
    ]);
  });

  it("fail a Toolset no tool declares that is not marked empty", () => {
    expect(emptyToolsetGaps(SHIPPED, [])).toEqual(["trash: holds no tool but is not in EMPTY_TOOLSETS"]);
  });
});
