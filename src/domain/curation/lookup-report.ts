// What one calibre_lookup_metadata call answers (ADR-0041, #461): the key the Book was found by, what
// Calibre's metadata sources found, the Metadata proposal made of it and why to distrust it. Pure.
import type { NoIsbnReason } from "./isbn-finding.js";
import type { LookupCandidate } from "./metadata-lookup.js";
import type { MetadataProposal } from "./metadata-proposal.js";

/**
 * No lookup but the first is started once this much of the call has passed. An MCP client may give a tool
 * only 60 s; a lookup usually takes 16 to 29 s, so one started before this ends in time. A slow one, which
 * the adapter stops at 50 s, does not: waiting for it still serves the clients that wait longer.
 */
export const LOOKUP_START_MS = 40_000;

/** How a call ended: a proposal, or why it has none. */
export type LookupOutcome = "proposal" | "nothing_to_propose" | "not_found" | "no_lookup_key";

/** The result the proposal is made from, as Calibre's sources gave it: untrusted text from the web. */
export interface FoundMetadata {
  title: string | null;
  authors: string[];
  /** The result's ids by scheme (`google`, `amazon`), the ISBN left out: Calibre names a result's sources in no other way. */
  sourceIds: Record<string, string>;
}

/** The result of one calibre_lookup_metadata call. */
export interface LookupReport {
  libraryId: string;
  bookId: number;
  title: string;
  outcome: LookupOutcome;
  /** The key that found the Book (`isbn:9780306406157`, `title:Dune / Frank Herbert`); null when none did. */
  key: string | null;
  /** Every key looked up by, in order. */
  tried: string[];
  found: FoundMetadata | null;
  /** Set only when the outcome is `proposal`. */
  proposal: Pick<MetadataProposal, "fields" | "changes"> | null;
  /** Reasons to distrust the proposal, and what was not tried. */
  warnings: string[];
  /** Why the Book's text gave no ISBN, when that left no key; null otherwise, and when its file could not be read. */
  noIsbn: NoIsbnReason | null;
  /** Whether the Write gate is off, so calibre_update_book is not listed and the human applies the proposal in Calibre. */
  writesOff: boolean;
}

/** What a report says of a result. */
export function foundMetadata({ title, authors, identifiers }: LookupCandidate): FoundMetadata {
  const ids = Object.entries(identifiers ?? {}).filter(([scheme]) => scheme !== "isbn");
  return { title: title ?? null, authors: authors ?? [], sourceIds: Object.fromEntries(ids) };
}
