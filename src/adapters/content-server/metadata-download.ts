// Calibre's `/metadata-download` routes (#457, Calibre 9.19+): start one lookup of a Book's metadata,
// poll it until Calibre's sources are done, and read what they found. Shapes as #457 recorded them on
// Calibre 9.20 (docs/research/metadata-download.md).
import type { ContentServer } from "../../app/ports/content-server.js";
import type { Clock } from "./http/clock.js";
import type { Transport } from "./http/transport.js";

/** The lookup method of the ContentServer port over `transport`, waiting on `clock`. */
export function lookupMetadataOver(transport: Transport, clock: Clock): ContentServer["lookupMetadata"] {
  return () => {
    throw new Error(`not implemented: lookupMetadata over ${transport.url} at ${clock.now()}`);
  };
}
