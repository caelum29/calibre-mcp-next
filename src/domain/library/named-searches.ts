// The Saved searches and Virtual libraries of a Library (GLOSSARY, ADR-0044) by name: what the Content
// Server says of them without write access, and how many of the names a result lists (#498). Pure.

/** The names of a Library's Saved searches and Virtual libraries, each kind `unknown` when its read failed. */
export interface NamedSearches {
  savedSearches: string[] | "unknown";
  virtualLibraries: string[] | "unknown";
}

/** A result names this many of one kind: a Library with many must not flood it (#486). */
export const MAX_LISTED_NAMES = 20;

/** The names of one kind as a result lists them, with how many it leaves out, absent when none. */
export type ListedNames = { names: string[]; unlistedCount?: number } | "unknown";
