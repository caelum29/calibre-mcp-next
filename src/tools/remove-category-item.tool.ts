// calibre_remove_category_item: take one tag, series, publisher or custom column value off every Book
// that carries it, only on the human's Confirmation (#240, ADR-0037). Calibre's trash cannot undo it, so
// the result names the Books that lost it. Listed only with the Write gate on (ADR-0009).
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

const removeItemInput = z.object(itemParams);

const removeItemOutput = z.object({
  outcome: z.enum(["preview", "removed", "declined"]),
  ...itemOutput,
  // The Books that lost the item, so they can be given it back.
  book_ids: z.array(z.number()),
});

/** `calibre_remove_category_item`: remove one Category item from its Books once the human confirmed the Preview. */
@Injectable()
export class RemoveCategoryItemTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(CHANGE_CATEGORY_ITEM) private readonly run: ChangeCategoryItem,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

  @Tool({
    name: "calibre_remove_category_item",
    title: "Remove a tag, series or publisher from Calibre",
    description:
      "Remove a tag, series, publisher or custom column value from every book that has it; the books stay. Use it to " +
      "clear that metadata value from the whole Library, or delete an item nobody needs; query limits it to the " +
      "Books a search finds. Any number of Books, in one step: no need to find them first. Calibre's " +
      "trash cannot bring it back, so the result lists the Books that lost it. Nothing changes without the user's " +
      "yes: clients that can ask the user show them the change; in others the first call returns a Preview and a " +
      "confirmation, passed back after the user agrees. When other Books carry the item by then, nothing is written " +
      "and a new Preview comes back. Fails when no Book has the item, for authors (rename them instead) and other " +
      "unsupported fields, and on Calibre below 9.18. Not for joining two items: use calibre_rename_category_item " +
      "instead. Not for chosen Books: use calibre_update_books instead.",
    inputSchema: removeItemInput,
    outputSchema: removeItemOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  })
  /** The Preview as a form for the human or as an in-band result, or the remove their yes applies. */
  async removeCategoryItem(
    input: z.infer<typeof removeItemInput>,
    ctx: McpContext,
  ): Promise<ToolResult | InputRequiredResult> {
    const { field, item, query } = input;
    const request = { action: "remove", field, item, query, library: input.library_id } as const;
    return confirmedWrite(ctx, input.confirmation, {
      run: (confirmation) => this.run({ ...request, confirmation }),
      question: formatItemQuestion,
      facts: itemFacts,
      result: (report) => itemResult(this.nonces, "remove", report),
    });
  }
}
