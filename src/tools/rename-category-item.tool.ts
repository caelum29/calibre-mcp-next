// calibre_rename_category_item: rename one tag, author, series, publisher or custom column value on every
// Book that carries it, or merge it into another, only on the human's Confirmation (#240, #276, ADR-0037). The
// Confirmation is bound to the Books' ids: other Books by then give a new Preview. Listed only with the
// Write gate on (ADR-0009).
import { Inject, Injectable } from "@nestjs/common";
import { Tool, type McpContext } from "@nestjs/mcp";
import { z } from "zod";
import { CHANGE_CATEGORY_ITEM, type ChangeCategoryItem } from "../app/change-category-item.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { formatItemQuestion } from "../domain/write/category-item-text.js";
import { itemFacts, itemOutput, itemParams, itemResult } from "./kit/category-item-wire.js";
import { confirmedWrite } from "./kit/confirmed-write.js";
import type { InputRequiredResult, ToolResult } from "./kit/types.js";
import type { Toolset } from "../domain/kernel/toolset.js";

const renameItemInput = z.object({
  ...itemParams,
  new_name: z
    .string()
    .describe(
      "The new name, one item (no comma in a tag, no & in an author). A name the Library already has merges the two items.",
    ),
});

const renameItemOutput = z.object({
  outcome: z.enum(["preview", "renamed", "nothing_to_change", "declined"]),
  ...itemOutput,
  new_name: z.string(),
  // How many Books already carry the new name; null when the rename merges nothing.
  merges_into_book_count: z.number().nullable(),
  // What a Preview of an author rename adds (#276); null for any other Field and outcome.
  author_rename: z
    .object({
      moved_book_count: z.number(),
      first_moved_book_id: z.number().nullable(),
      own_sort: z.enum(["computed", "kept"]),
      reordered_books: z.array(z.object({ book_id: z.number(), authors: z.string() })),
      reordered_book_count: z.number(),
    })
    .nullable(),
});

/** `calibre_rename_category_item`: rename or merge one Category item once the human confirmed the Preview. */
@Injectable()
export class RenameCategoryItemTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(CHANGE_CATEGORY_ITEM) private readonly run: ChangeCategoryItem,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_rename_category_item",
    title: "Rename a tag, author, series or publisher in Calibre",
    description:
      "Rename a tag, author, series, publisher or custom column value on every book that has it, or merge it into " +
      "another. Use it to edit that metadata value everywhere: fix a name or its case, or join two spellings, in the " +
      "whole Library; query limits it to the Books a search finds. Any number of Books, in one step. An author " +
      "rename also moves the folder of each Book " +
      "whose first author changes, and the Preview says so. Nothing changes without the user's yes: clients that can " +
      "ask the user show them the change; in others the first call returns a Preview and a confirmation, passed back " +
      "after the user agrees. When other Books carry the item by then, nothing is written and a new Preview comes " +
      "back. Fails when no Book has the item, for unsupported fields, and on Calibre below 9.18. " +
      "Not for changing tags or fields of chosen Books: use calibre_update_books instead.",
    inputSchema: renameItemInput,
    outputSchema: renameItemOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  /** The Preview as a form for the human or as an in-band result, or the rename their yes applies. */
  async renameCategoryItem(
    input: z.infer<typeof renameItemInput>,
    ctx: McpContext,
  ): Promise<ToolResult | InputRequiredResult> {
    const { field, item, query } = input;
    const request = {
      action: "rename",
      field,
      item,
      newName: input.new_name,
      query,
      library: input.library_id,
    } as const;
    return confirmedWrite(ctx, input.confirmation, {
      run: (confirmation) => this.run({ ...request, confirmation }),
      question: formatItemQuestion,
      facts: itemFacts,
      result: (report) => itemResult(this.nonces, "rename", report),
    });
  }
}
