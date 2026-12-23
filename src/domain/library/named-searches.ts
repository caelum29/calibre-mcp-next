// The Saved searches and Virtual libraries of a Library (GLOSSARY, ADR-0044) by name: what the Content
// Server says of them without write access, and how many of the names a result lists (#498). Pure.

/** The names of a Library's Saved searches and Virtual libraries, each kind `unknown` when its read failed. */
export interface NamedSearches {
  savedSearches: string[] | "unknown";
  virtualLibraries: string[] | "unknown";
}

/** A result names this many of one kind: a Library with many must not flood it (#486). */
const MAX_LISTED_NAMES = 20;

/** The names of one kind as a result lists them, with how many it leaves out, absent when none. */
export type ListedNames = { names: string[]; unlistedCount?: number } | "unknown";

/** The first {@link MAX_LISTED_NAMES} of `names`, in the order given; undefined when the Library has none. */
export function listedNames(names: readonly string[] | "unknown"): ListedNames | undefined {
  if (names === "unknown") return names;
  if (names.length === 0) return undefined;
  const unlistedCount = names.length - MAX_LISTED_NAMES;
  return { names: names.slice(0, MAX_LISTED_NAMES), ...(unlistedCount > 0 && { unlistedCount }) };
}

/** A `search:` or `vl:` term that names no Saved search or Virtual library of the Library. */
export interface UnknownNamedSearch {
  kind: keyof NamedSearches;
  /** The term as the expression has it: `search:"=Rustt"`. */
  term: string;
  /** Every name of that kind the Library has. */
  names: string[];
}

/** Whether `query` holds a `search:` or `vl:` term, so its names are worth reading. */
export function hasNamedSearch(query: string): boolean {
  throw new Error(`not implemented: ${query}`);
}

/**
 * The first term of `query` that names a Saved search or Virtual library `named` lacks; undefined when
 * every one is there, and for a kind whose names are unknown.
 */
export function unknownNamedSearch(query: string, named: NamedSearches): UnknownNamedSearch | undefined {
  throw new Error(`not implemented: ${query} ${Object.keys(named).join(",")}`);
}
