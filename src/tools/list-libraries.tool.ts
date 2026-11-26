// calibre_list_libraries: the Libraries the Content Server serves, with their Library IDs, display
// names, Book counts and the default one. Always loaded (ADR-0008): finding the right Library is
// the first step of most sessions.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { listLibraries } from "../app/list-libraries.js";
import { CONTENT_SERVER, type ContentServer } from "../app/ports.js";
import { describeContentServerError } from "../domain/content-server-error.js";
import { formatLibraryListing } from "../domain/library-listing.js";
import { toolError, toolOk } from "./result.js";
import type { ToolResult } from "./types.js";

const listLibrariesOutput = z.object({
  libraries: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      isDefault: z.boolean(),
      bookCount: z.union([z.number().int(), z.literal("unknown")]),
    }),
  ),
  unlistedDefault: z.string().nullable(),
});

/** `calibre_list_libraries`: the Libraries the Content Server serves, and the default one. */
@Injectable()
export class ListLibrariesTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(@Inject(CONTENT_SERVER) private readonly server: ContentServer) {}

  @Tool({
    name: "calibre_list_libraries",
    title: "List Calibre libraries",
    description:
      "List my Calibre libraries and how many books each one has. Gives each Library's Library ID, " +
      "its display name, its Book count and which Library is the default. Use it when the user names " +
      "a library or has several, to pick the right Library ID. Not for checking whether Calibre is " +
      "reachable or how this server is set up: use calibre_status instead. When the Content Server " +
      "cannot be reached the result is an error with its code and the next step. Takes no arguments.",
    outputSchema: listLibrariesOutput,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: { "anthropic/alwaysLoad": true },
  })
  async listLibraries(): Promise<ToolResult> {
    const listing = await listLibraries({ server: this.server });
    if (!listing.ok) return toolError(listing.error.code, describeContentServerError(listing.error));
    return toolOk(formatLibraryListing(listing.value), listing.value);
  }
}
