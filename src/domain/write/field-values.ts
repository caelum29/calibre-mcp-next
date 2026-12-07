// Field value rules of a write, ported from the Old server's src/domain/book-fields.ts (ADR-0017):
// whether two values of one Field are the same (the diff, #202), and whether a value read back is
// the one a write asked for, allowing for how Calibre stores it (the re-read check, ADR-0027). Pure.
import { calendarDay } from "../book/calendar-day.js";

/**
 * Accepted shapes for one field's new value; a `null` identifier scheme removes it (#563). A
 * boolean and `null` (clear the Field) are for custom columns, which the Old server could not set.
 */
export type ChangeValue = string | number | boolean | null | string[] | Record<string, string | null>;

/** A write's new value per Field name (`title`, `#shelf`): what set-fields takes as `changes`. */
export type FieldChanges = Record<string, ChangeValue>;

/** A map of Field values, such as identifiers by scheme. */
export interface FieldMap {
  readonly [key: string]: FieldValue;
}

/** One Field's value as written or read back; absent and every empty shape count as the same. */
export type FieldValue = string | number | boolean | null | undefined | readonly FieldValue[] | FieldMap;

/** A Book's Fields as stored, by Field name (`title`, `#shelf`), in the units `/ajax/book` uses. */
export type StoredFields = Readonly<Record<string, FieldValue>>;

/**
 * Whether a re-read value is the value we asked for, allowing only for how Calibre stores it:
 * surrounding spaces stripped, tags/languages as case-insensitive sets (Calibre sorts them and
 * keeps the library's spelling), authors in order, and a pubdate on the same day (it adds a time
 * and may shift by the timezone). Adapted from the Old server: set-fields takes JSON arrays and
 * numbers, so the calibredb rules for a list given as one string and a number given as text are gone.
 */
export function matchesIntended(field: string, after: FieldValue, intended: ChangeValue): boolean {
  const want = tidy(field, intended);
  const got = tidy(field, after);
  if (sameFieldValue(got, want)) return true;
  if (field === "tags" || field === "languages") return sameNameSet(got, want);
  if (field === "authors") return sameNameList(got, want);
  return field === "pubdate" && sameDay(got, want);
}

// Calibre strips surrounding whitespace and splits an "A & B" author entry, so compare
// both sides that way: a landed write must not read as unverified over a space (#380 review).
function tidy(field: string, v: FieldValue): FieldValue {
  if (typeof v === "string") return v.trim();
  if (!isList(v)) return v;
  return v.flatMap((x): FieldValue[] => {
    if (typeof x !== "string") return [x];
    const parts = field === "authors" ? x.split(" & ") : [x];
    return parts.map((t) => t.trim()).filter(Boolean);
  });
}

const isList = (v: FieldValue): v is readonly FieldValue[] => Array.isArray(v);

function sameNameList(a: FieldValue, b: FieldValue): boolean {
  return isList(a) && isList(b) && a.length === b.length && a.every((x, i) => sameEntry(x, b[i]));
}

const has = (list: readonly FieldValue[], x: FieldValue): boolean => list.some((y) => sameEntry(x, y));

function sameNameSet(a: FieldValue, b: FieldValue): boolean {
  if (!isList(a) || !isList(b)) return false;
  return a.every((x) => has(b, x)) && b.every((x) => has(a, x));
}

/**
 * Whether a custom date column holds the day asked for (#431): Calibre stores a day as local midnight
 * in UTC, so the calendar day of the stored instant (#393) must be that day exactly. Cleared holds
 * cleared.
 */
export function holdsDay(stored: FieldValue, intended: ChangeValue): boolean {
  if (isEmptyValue(stored) || isEmptyValue(intended)) return isEmptyValue(stored) && isEmptyValue(intended);
  return typeof stored === "string" && typeof intended === "string" && calendarDay(stored) === calendarDay(intended);
}

const DAY_MS = 86_400_000;

// ±1 day: Calibre stores a date-only pubdate as a local midnight, read back in UTC, and moves
// the 1st to the 2nd and a month's last day back one (except 31 Dec) on purpose (#495)
const day = (v: FieldValue): number => (typeof v === "string" ? Date.parse(v.slice(0, 10)) : Number.NaN);

function sameDay(a: FieldValue, b: FieldValue): boolean {
  const da = day(a);
  const db = day(b);
  return Number.isFinite(da) && Number.isFinite(db) && Math.abs(da - db) <= DAY_MS;
}

// Calibre reads a cleared field back as absent, "", [] or {} depending on the field, so
// clearing an already-empty field must not show up as a change (#202).
function isEmptyValue(v: FieldValue): boolean {
  if (v === null || v === undefined || v === "") return true;
  if (isList(v)) return v.length === 0;
  return typeof v === "object" && Object.keys(v).length === 0;
}

const isMap = (v: FieldValue): v is FieldMap => typeof v === "object" && v !== null && !isList(v);

/**
 * Value equality for one field's before/after (#202). Arrays compare element-wise in order
 * (author order is meaningful); plain objects (identifiers) ignore key order, since the
 * server may return the same map in a different order; every "empty" shape equals every other.
 */
export function sameFieldValue(a: FieldValue, b: FieldValue): boolean {
  if (a === b || (isEmptyValue(a) && isEmptyValue(b))) return true;
  if (isList(a) || isList(b)) {
    return isList(a) && isList(b) && a.length === b.length && a.every((v, i) => sameFieldValue(v, b[i]));
  }
  if (isMap(a) && isMap(b)) {
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => k in b && sameFieldValue(a[k], b[k]));
  }
  return false;
}

/**
 * Whether two names are the same Calibre item (tag, author, language, identifier type).
 * Calibre keeps one case-insensitive item per name (its Python layer lowercases, Cyrillic
 * included), so setting `python` on a book with `Python` RENAMES that item library-wide.
 * Strings only, exact otherwise: no trim or NFC here (Calibre strips tags itself), and
 * identifier VALUES are not names — compare those exactly.
 */
export function sameItemName(a: string, b: string): boolean {
  return a === b || a.toLowerCase() === b.toLowerCase();
}

// One list entry vs another: names case-insensitively, anything else structurally.
function sameEntry(a: FieldValue, b: FieldValue): boolean {
  return typeof a === "string" && typeof b === "string" ? sameItemName(a, b) : sameFieldValue(a, b);
}
