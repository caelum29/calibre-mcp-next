// The structuredContent of calibre_merge_books (#493): its output schema and each report under its wire names,
// field by field (ADR-0008). A field a report has nothing for is left out, which keeps the schema lean
// (ADR-0010); the facts, the Formats and the steps come in the words of the text.
import { z } from "zod";
import { fenceLongValues } from "../../domain/book-text/long-value.js";
import { factWords } from "../../domain/curation/book-facts.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import type { MergePreview, MergeReport } from "../../domain/write/book-merge.js";
import {
  doneWords,
  failureWords,
  fieldChanges,
  formatWords,
  mergeNotes,
  shownPreview,
  stoppedNotes,
} from "../../domain/write/book-merge-text.js";
import { CHOSEN_BOOK_FIELDS, chosenBookWire } from "./chosen-book-wire.js";
import type { WrapBookText } from "./fenced-result.js";

export const mergeBooksOutput = z.object({
  outcome: z.enum(["preview", "merged", "stopped", "declined"]),
  library_id: z.string(),
  target_id: z.number(),
  source_ids: z.array(z.number()),
  link: z.string(),
  verdict: z.string().optional(),
  books: z.array(z.object({ ...CHOSEN_BOOK_FIELDS, link: z.string() })).optional(),
  shared: z.array(z.string()).optional(),
  differ: z.array(z.string()).optional(),
  formats: z.array(z.string()).optional(),
  // before and after: any JSON value, as the Field's own shape sets it
  fields: z.array(z.object({ field: z.string(), before: z.unknown(), after: z.unknown() })).optional(),
  notes: z.array(z.string()).optional(),
  confirmation: z.string().optional(),
  expires_at: z.string().optional(),
  steps_done: z.array(z.string()).optional(),
  failed: z.string().optional(),
});

/** The Preview's own fields; long titles, authors and Field values fenced as its text fences them (#478). */
function previewWire(preview: MergePreview, wrap: WrapBookText): JsonObject {
  const shown = shownPreview(preview, fenceLongValues(wrap));
  const { facts, confirmation, expiresAt } = shown;
  return {
    verdict: facts.verdict,
    books: facts.books.map((book) => ({ ...chosenBookWire(book), link: book.link })),
    shared: facts.shared.map(factWords),
    differ: facts.differ.map(factWords),
    formats: formatWords(shown),
    fields: fieldChanges(shown).map(({ field, before, after }) => ({ field, before, after })),
    notes: mergeNotes(preview),
    confirmation,
    expires_at: expiresAt,
  };
}

/** The report under its wire names (ADR-0008, *Wire names*). */
export function mergeWireOf(report: MergeReport, wrap: WrapBookText): JsonObject {
  const base = {
    outcome: report.outcome,
    library_id: report.libraryId,
    target_id: report.targetId,
    source_ids: report.sourceIds,
    link: report.link,
  };
  switch (report.outcome) {
    case "preview":
      return { ...base, ...previewWire(report, wrap) };
    case "merged":
      return { ...base, steps_done: report.steps.map(doneWords) };
    case "stopped":
      return {
        ...base,
        steps_done: report.steps.map(doneWords),
        ...("failed" in report && { failed: failureWords(report.failed) }),
        // steps unconfirmed and not done: fields of their own would pass the schema budget (ADR-0010)
        notes: stoppedNotes(report),
      };
    case "declined":
      return base;
  }
}
