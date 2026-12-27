// How a call names a Book: its numeric book id, or its uuid (bare or as `uuid:…`). Pure.
import { isCount } from "../kernel/cursor.js";

export type BookRef = { kind: "id"; id: number } | { kind: "uuid"; uuid: string };

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/**
 * A Book of a list once the list's uuids are looked up: its numeric id, or, when it names no Book, the
 * uuid or other string as the call gave it.
 */
export type ResolvedBookRef = number | string;

/** Whether a value of a Cursor is one: a number as a string is not, since a list holds it as the number. */
export const isResolvedBookRef = (value: unknown): value is ResolvedBookRef =>
  typeof value === "string" ? numericBookRef(value) === undefined : isCount(value);

/** The numeric ids among `ids`, in their order: the Books a read can ask for. */
export const bookIdsOf = (ids: readonly ResolvedBookRef[]): number[] => ids.filter((id) => typeof id === "number");

/** `ids` without repeats: the numeric ones ascending, then what names no Book. */
export const distinctBookIds = (ids: readonly ResolvedBookRef[]): ResolvedBookRef[] => {
  const distinct = [...new Set(ids)];
  return [
    ...bookIdsOf(distinct).toSorted((a, b) => a - b),
    ...distinct.filter((id) => typeof id === "string").toSorted(),
  ];
};

/** The Book a call names; undefined for a string that is not a number, a uuid or `uuid:` plus one. */
export function parseBookRef(id: number | string): BookRef | undefined {
  if (typeof id === "number") return { kind: "id", id };
  const trimmed = id.trim();
  if (/^\d+$/.test(trimmed)) return { kind: "id", id: Number(trimmed) };
  const bare = trimmed.replace(/^uuid:/i, "");
  return UUID.test(bare) ? { kind: "uuid", uuid: bare.toLowerCase() } : undefined;
}

/** The numeric book id a ref states itself; undefined for a uuid, which needs a search, and for no ref. */
export function numericBookRef(id: number | string): number | undefined {
  const ref = parseBookRef(id);
  return ref?.kind === "id" ? ref.id : undefined;
}

/** Whether a call names a Book by anything but its number, so only its Library says which Book that is. */
export const needsLibrary = (refs: readonly (number | string)[]): boolean =>
  refs.some((ref) => numericBookRef(ref) === undefined);

/**
 * The Calibre search expression that matches exactly the Book with this uuid. Safe to build by
 * hand: a parsed uuid holds only hex digits and dashes.
 */
export const uuidQuery = (uuid: string): string => `uuid:"=${uuid}"`;
