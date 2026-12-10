// The Annotations capability of the ContentServer port (ADR-0046): a search of a Library's highlights
// and notes, sent as the request annotations-command.ts builds and read by its parser.
import type { ContentServer } from "../../app/ports/content-server.js";
import { annotationsRequest, parseAnnotationsAnswer } from "./annotations-command.js";
import type { Transport } from "./http/transport.js";

/** The port's Annotations call, sent through `transport`. */
export function annotationsOver(transport: Transport): Pick<ContentServer, "annotations"> {
  return {
    async annotations(libraryId, search) {
      const outcome = await transport.read(annotationsRequest(libraryId, search));
      return outcome.ok ? parseAnnotationsAnswer(transport.url, search, outcome.value) : outcome;
    },
  };
}
