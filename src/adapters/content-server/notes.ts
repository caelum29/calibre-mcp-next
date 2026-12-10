// The Notes capability of the ContentServer port (ADR-0046): a search of a Library's notes on
// Category items and one item's note, built and read by notes-command.ts.
import type { ContentServer } from "../../app/ports/content-server.js";
import type { AdapterReads } from "./adapter-reads.js";
import type { Transport } from "./http/transport.js";
import { noteTarget, notesSearchRequest, parseNoteAnswer, parseNotesAnswer } from "./notes-command.js";

/** The port's Notes calls, sent through `transport` and read with `reads`. */
export function notesOver(transport: Transport, reads: AdapterReads): Pick<ContentServer, "notes" | "note"> {
  const base = transport.url;
  return {
    async notes(libraryId, query) {
      const outcome = await transport.read(notesSearchRequest(libraryId, query));
      return outcome.ok ? parseNotesAnswer(base, query, outcome.value) : outcome;
    },
    async note(libraryId, ref) {
      // A 404 names an item or Category Calibre lacks: an answer, not a failure to retry.
      const outcome = await reads.get(noteTarget(libraryId, ref));
      return outcome.ok ? parseNoteAnswer(base, ref, outcome.value) : outcome;
    },
  };
}
