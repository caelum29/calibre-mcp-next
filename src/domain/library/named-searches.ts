// The Saved searches and Virtual libraries of a Library (GLOSSARY, ADR-0044) by name: how many of the
// names a result lists, and which term of an expression names one the Library lacks (#498). Pure.
import { LONG_VALUE_CHARS } from "../book-text/long-value.js";
import { valueTerms, type ValueTerm } from "../book/search-expression.js";
import { cut, oneLine } from "../kernel/one-line.js";

/** The names of a Library's Saved searches and Virtual libraries, each kind `unknown` when its read failed. */
export interface NamedSearches {
  savedSearches: string[] | "unknown";
  virtualLibraries: string[] | "unknown";
}

/** A Saved search or a Virtual library as Calibre stores it (#499). */
export interface NamedDefinition {
  name: string;
  /** Its Search expression. */
  expression: string;
}

/** A Virtual library as Calibre's `list` gives it (#500). */
export interface CountedDefinition extends NamedDefinition {
  /** How many Books Calibre finds with the expression; null when it cannot run it. */
  bookCount: number | null;
}

/** One Saved search or Virtual library, by its kind and name. */
export interface NamedSearch {
  kind: keyof NamedSearches;
  name: string;
}

/** A result names this many of one kind: a Library with many must not flood it (#486). */
export const MAX_LISTED_NAMES = 20;

/** The first names of one kind, with how many are left out, absent when none. */
type FirstNames = { names: string[]; unlistedCount?: number };

/** The names of one kind as a result lists them. */
export type ListedNames = FirstNames | "unknown";

function firstNames(names: readonly string[]): FirstNames {
  const unlistedCount = names.length - MAX_LISTED_NAMES;
  return { names: names.slice(0, MAX_LISTED_NAMES), ...(unlistedCount > 0 && { unlistedCount }) };
}

/** The first {@link MAX_LISTED_NAMES} of `names`, in the order given; undefined when the Library has none. */
export function listedNames(names: readonly string[] | "unknown"): ListedNames | undefined {
  if (names === "unknown") return names;
  return names.length === 0 ? undefined : firstNames(names);
}

/** A `search:` or `vl:` term that names no Saved search or Virtual library of the Library. */
export interface UnknownNamedSearch {
  kind: keyof NamedSearches;
  /** The term as the expression has it: `search:"=Rustt"`. */
  term: string;
  /** Every name of that kind the Library has. */
  names: string[];
}

/** What Calibre calls each kind, and how it reads a name of it in an expression. */
interface Kind {
  one: string;
  many: string;
  /** How to write a name, for the model. */
  form: string;
  /** Whether the value of a term is one of `names` to Calibre (#497, docs/test-library.md). */
  isAmong: (value: string, names: readonly string[]) => boolean;
}

const KINDS: Readonly<Record<keyof NamedSearches, Kind>> = {
  savedSearches: {
    one: "Saved search",
    many: "Saved searches",
    form: 'search:"=Name"',
    // Calibre ignores case and one leading =.
    isAmong: (value, names) => {
      const wanted = value.replace(/^=/, "").toLowerCase();
      return names.some((name) => name.toLowerCase() === wanted);
    },
  },
  virtualLibraries: {
    one: "Virtual library",
    many: "Virtual libraries",
    form: 'vl:"Name", in its own upper and lower case and without =',
    // An empty vl: finds no Book in Calibre instead of failing, so it is no unknown name.
    isAmong: (value, names) => value === "" || names.includes(value),
  },
};

/** The Field an expression names each kind by. */
const KIND_OF_WORD: ReadonlyMap<string, keyof NamedSearches> = new Map([
  ["search", "savedSearches"],
  ["vl", "virtualLibraries"],
]);

/** The `search:` and `vl:` terms of `query`, each with its kind; Calibre reads a Field's name in any case. */
function namedTerms(query: string): (ValueTerm & { kind: keyof NamedSearches })[] {
  return valueTerms(query).flatMap((term) => {
    const kind = KIND_OF_WORD.get(term.word.toLowerCase());
    return kind ? [{ ...term, kind }] : [];
  });
}

/** Whether `query` holds a `search:` or `vl:` term, so its names are worth reading. */
export const hasNamedSearch = (query: string): boolean => namedTerms(query).length > 0;

/**
 * The first term of `query` that names a Saved search or Virtual library `named` lacks; undefined when
 * every one is there, and for a kind whose names are unknown.
 */
export function unknownNamedSearch(query: string, named: NamedSearches): UnknownNamedSearch | undefined {
  for (const { kind, value, term } of namedTerms(query)) {
    const names = named[kind];
    if (names !== "unknown" && !KINDS[kind].isAmong(value, names)) return { kind, term, names };
  }
  return undefined;
}

/** Whether a term of `query` names `one`, a Saved search or Virtual library, as Calibre reads the name. */
export function namesDefinition(query: string, { kind, name }: NamedSearch): boolean {
  // An empty vl: is no unknown name (isAmong), but it names nothing either.
  return namedTerms(query).some(
    (term) => term.kind === kind && term.value !== "" && KINDS[kind].isAmong(term.value, [name]),
  );
}

/** A name in quotes, on one line; a long one cut, since an error has no fence to put it in. */
export const quotedName = (name: string): string => `"${cut(oneLine(name), LONG_VALUE_CHARS)}"`;

/** Names on one line, each in quotes since it may hold a comma, then how many are left out. */
export function namesLine({ names, unlistedCount }: FirstNames, show = quotedName): string {
  return `${names.map(show).join(", ")}${unlistedCount === undefined ? "" : `, and ${unlistedCount} more`}`;
}

/** What the model reads of an unknown name: the term, the names the Library has and how to write one. */
export function describeUnknownNamedSearch({ kind, term, names }: UnknownNamedSearch): string {
  const { one, form } = KINDS[kind];
  const how = names.length === 0 ? "" : ` Write one as ${form}.`;
  return `${term} names no ${one} this Library has. ${namesOfKind(kind, names)}${how}`;
}

/** The names a Library has of one kind, the first {@link MAX_LISTED_NAMES}, for an error about a name it lacks. */
export function namesOfKind(kind: keyof NamedSearches, names: readonly string[]): string {
  const { many } = KINDS[kind];
  return names.length === 0 ? `It has no ${many}.` : `Its ${many}: ${namesLine(firstNames(names))}.`;
}
