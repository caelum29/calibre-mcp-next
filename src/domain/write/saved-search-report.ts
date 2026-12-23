// What one calibre_manage_saved_searches call did (#499): the list, the Saved search it created or
// replaced, the Preview of a removal with its Confirmation, the removal, the human's no, and a write of
// unknown outcome. Pure.
import type { ContentServerError } from "../content-server/content-server-error.js";
import type { ErrorCode } from "../kernel/error-codes.js";
import type { NamedReferences } from "../library/named-search-references.js";
import type { NamedDefinition } from "../library/named-searches.js";

/** `list` counts the Books of this many Saved searches, one search each (#486). */
export const MAX_COUNTED = 20;

/** One Saved search as `list` shows it. */
export interface ListedSavedSearch extends NamedDefinition {
  /** `uncounted` past the first {@link MAX_COUNTED}, `unknown` when its search failed. */
  bookCount: number | "uncounted" | "unknown";
  /** Why the count is unknown: `invalid_query` is an expression Calibre cannot run. */
  countError?: ErrorCode;
}

/** Every Saved search of the Library. */
export interface SavedSearchList {
  outcome: "listed";
  libraryId: string;
  savedSearches: ListedSavedSearch[];
}

/** The Saved search a `save` stored, as Calibre holds it. */
interface Saved extends NamedDefinition {
  libraryId: string;
  /** The expression as the call gave it, when Calibre got it rewritten (ADR-0042). */
  askedExpression?: string;
  bookCount: number;
  /** The Search hints of the expression (#464); absent when there are none. */
  hints?: string[];
  /** The answer was lost, and a read afterwards found it stored (ADR-0027). */
  confirmedByReRead: boolean;
}

/** A Saved search the Library did not have. */
export interface SavedSearchCreated extends Saved {
  outcome: "created";
  /** It is the Library's first, and Calibre can no longer list its Categories until it restarts (#810). */
  restartCalibre: boolean;
}

/** A Saved search the Library had, with the expression it had. */
export interface SavedSearchReplaced extends Saved {
  outcome: "replaced";
  previousExpression: string;
}

/** What a removal would do, shown before anything changes, with the Confirmation that applies it. */
export interface SavedSearchPreview extends NamedDefinition {
  outcome: "preview";
  libraryId: string;
  /** Whose expressions name it, so Calibre can no longer run them after the removal. */
  references: NamedReferences;
  /** The signed Confirmation token of this Preview. */
  confirmation: string;
  /** ISO time from which the Confirmation is refused. */
  expiresAt: string;
}

/** The Saved search a confirmed removal removed. */
export interface SavedSearchRemoved extends NamedDefinition {
  outcome: "removed";
  libraryId: string;
  /** The answer was lost, and a read afterwards no longer found it (ADR-0027). */
  confirmedByReRead: boolean;
}

/** The human said no to the Preview: the Saved search stays. */
export interface SavedSearchDeclined {
  outcome: "declined";
  libraryId: string;
  name: string;
}

/** What one call did. */
export type SavedSearchReport =
  | SavedSearchList
  | SavedSearchCreated
  | SavedSearchReplaced
  | SavedSearchPreview
  | SavedSearchRemoved
  | SavedSearchDeclined;

/** A write sent with no answer, or answered 5xx, that one read did not confirm (ADR-0027). */
export type SavedSearchUnconfirmed = Extract<ContentServerError, { code: "write_unconfirmed" }> & {
  action: "save" | "remove";
  name: string;
};
