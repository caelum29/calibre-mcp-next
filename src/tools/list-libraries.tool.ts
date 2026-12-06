// calibre_list_libraries: the Libraries the Content Server serves, with their Library IDs, display
// names, Book counts and the default one. Always loaded (ADR-0008): finding the right Library is
// the first step of most sessions.
import { Inject, Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import { z } from "zod";
import { LIST_LIBRARIES, type ListLibraries } from "../app/list-libraries.js";
import { NONCE_SOURCE, type NonceSource } from "../app/ports/runtime.js";
import { describeContentServerError } from "../domain/content-server/content-server-error.js";
import { formatLibraryListing, type LibraryListing } from "../domain/library/library-listing.js";
import { fencedToolOk } from "./kit/fenced-result.js";
import { toolError } from "./kit/result.js";
import type { ToolResult } from "./kit/types.js";

const listLibrariesOutput = z.object({
  libraries: z.array(
    z.object({
      library_id: z.string(),
      name: z.string(),
      is_default: z.boolean(),
      book_count: z.union([z.number().int(), z.literal("unknown")]),
    }),
  ),
  unlisted_default: z.string().nullable(),
});

/** The listing under its wire names (ADR-0008, *Wire names*). */
function wireOf(listing: LibraryListing): z.infer<typeof listLibrariesOutput> {
  return {
    libraries: listing.libraries.map((l) => ({
      library_id: l.id,
      name: l.name,
      is_default: l.isDefault,
      book_count: l.bookCount,
    })),
    unlisted_default: listing.unlistedDefault,
  };
}

/** `calibre_list_libraries`: the Libraries the Content Server serves, and the default one. */
@Injectable()
export class ListLibrariesTool {
  // Explicit @Inject: the build does not emit decorator metadata (see AGENTS.md).
  constructor(
    @Inject(LIST_LIBRARIES) private readonly run: ListLibraries,
    @Inject(NONCE_SOURCE) private readonly nonces: NonceSource,
  ) {}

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
    const listing = await this.run();
    if (!listing.ok) return toolError(listing.error.code, describeContentServerError(listing.error));
    return fencedToolOk(this.nonces, {
      text: (fence) => formatLibraryListing(listing.value, fence),
      data: listing.value,
      fenceData: wireOf,
    });
  }
}
