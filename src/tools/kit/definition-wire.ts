// The wire names a Saved search and a Virtual library result share (#499, #500, ADR-0008): what names
// one, and a removal's Preview with its Confirmation.
import { z } from "zod";
import type { FenceLongValue } from "../../domain/book-text/long-value.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { NamedReferences } from "../../domain/library/named-search-references.js";
import type { DefinitionPreview } from "../../domain/write/definition-report.js";

/** `referenced_by` of an output schema. */
export const referencedBySchema = z.object({
  saved_searches: z.array(z.string()),
  virtual_libraries: z.array(z.string()),
});

/** The names that use one definition, each long one fenced. */
export const referencedByWire = (references: NamedReferences, fenceLong: FenceLongValue): JsonObject => ({
  saved_searches: references.savedSearches.map((name) => fenceLong(name)),
  virtual_libraries: references.virtualLibraries.map((name) => fenceLong(name)),
});

/** What a removal's Preview adds to the name and the expression. */
export const previewWire = (
  { references, confirmation, expiresAt }: DefinitionPreview,
  fenceLong: FenceLongValue,
): JsonObject => ({
  referenced_by: referencedByWire(references, fenceLong),
  confirmation,
  expires_at: expiresAt,
});
