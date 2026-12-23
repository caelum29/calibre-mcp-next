// calibre_manage_saved_searches: list, save or remove a Library's Saved searches (#499, ADR-0044), a
// removal only on the human's Confirmation (ADR-0003). Saving is part of the same tool, so it is listed
// only with the Write gate on (ADR-0009). An expression or a name over 200 chars is fenced (#478).
import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import type { Toolset } from "../domain/kernel/toolset.js";
import type { ToolResult } from "./kit/types.js";

const manageSavedSearchesInput = z.looseObject({});

/** `calibre_manage_saved_searches`: a Library's Saved searches, listed, saved or removed. */
@Injectable()
export class ManageSavedSearchesTool {
  /** Listed only when CALIBRE_MCP_TOOLSETS turns this Toolset on (#178). */
  static readonly toolset: Toolset = "write";

  @Tool({ name: "calibre_manage_saved_searches", inputSchema: manageSavedSearchesInput })
  /** Not implemented yet (#499). */
  manageSavedSearches(): Promise<ToolResult> {
    throw new Error("not implemented");
  }
}
