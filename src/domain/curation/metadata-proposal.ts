// The Metadata proposal of a lookup (GLOSSARY: Metadata proposal; ADR-0041): what the metadata found
// for a Book would fill, only where a Field is missing or weak. Ported from calibre-mcp
// src/domain/enrich/proposal.ts (ADR-0017); a warning stands where that lowered a confidence number. Pure.
import type { Book } from "../book/book.js";
import type { LookupCandidate } from "./metadata-lookup.js";

/** The Fields a proposal sets, as calibre_update_book takes them. */
export interface ProposedChanges {
  title?: string;
  authors?: string[];
  publisher?: string;
  /** The publication day, `YYYY-MM-DD`. */
  pubdate?: string;
  series?: string;
  seriesIndex?: number;
  identifiers?: { isbn: string };
}

/** One Field the proposal would fill. */
export interface ProposedField {
  field: keyof ProposedChanges;
  /** The value it replaces; undefined when the Book has none. */
  current: string | string[] | undefined;
  proposed: NonNullable<ProposedChanges[keyof ProposedChanges]>;
  reason: "missing" | "weak";
}

/** What a lookup's result would fill in a Book, and why to distrust it. */
export interface MetadataProposal {
  /** In the order the text lists them. */
  fields: ProposedField[];
  changes: ProposedChanges;
  warnings: string[];
}

/** What the proposal reads of the Book as it is. */
export type ProposedBook = Pick<Book, "title" | "authors" | "identifiers" | "publisher" | "published" | "series">;

/** The result a proposal is made from, and whether its title fits the Book's. */
export interface ChosenCandidate {
  candidate: LookupCandidate;
  agrees: boolean;
}

/** The first result whose title fits the Book's, else Calibre's best match; undefined for no result. */
export function chooseCandidate(
  _book: Pick<ProposedBook, "title" | "authors">,
  _candidates: readonly LookupCandidate[],
): ChosenCandidate | undefined {
  throw new Error("not implemented");
}

/** What `found` would fill in `current`: only missing or weak Fields, none of `ignoredFields`. */
export function buildProposal(
  _current: ProposedBook,
  _found: LookupCandidate,
  _ignoredFields: readonly string[] = [],
): MetadataProposal {
  throw new Error("not implemented");
}
