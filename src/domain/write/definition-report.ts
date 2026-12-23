// What the removal of a Saved search or a Virtual library answers (#499, #500): the Preview with its
// Confirmation, the removal, the human's no, and a write of unknown outcome. Pure.
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { NamedReferences } from "../library/named-search-references.js";
import type { NamedDefinition } from "../library/named-searches.js";

/** What a removal would do, shown before anything changes, with the Confirmation that applies it. */
export interface DefinitionPreview extends NamedDefinition {
  outcome: "preview";
  libraryId: string;
  /** Whose expressions name it, so Calibre can no longer run them after the removal. */
  references: NamedReferences;
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** What a confirmed removal removed. */
export interface DefinitionRemoved extends NamedDefinition {
  outcome: "removed";
  libraryId: string;
  /** The answer was lost, and a read afterwards no longer found it (ADR-0027). */
  confirmedByReRead: boolean;
}

/** The human said no to the Preview: nothing is removed. */
export interface DefinitionDeclined {
  outcome: "declined";
  libraryId: string;
  name: string;
}

/** A write sent with no answer, or answered 5xx, that one read did not confirm (ADR-0027). */
export type DefinitionUnconfirmed<Action extends string> = Extract<
  ContentServerError,
  { code: "write_unconfirmed" }
> & {
  action: Action;
  name: string;
};
