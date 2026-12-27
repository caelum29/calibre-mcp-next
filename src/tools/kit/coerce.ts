// Input coercion for tool arguments: some clients forward arguments without type coercion, so a
// number, array or object reaches the server as a string and plain zod answers -32602. These
// helpers turn the string form into the real value before validation. Never `z.coerce.boolean()`:
// it reads the string "false" as true.
import { z } from "zod";
import type { Limit } from "../../domain/kernel/limit.js";

/** Wrap `schema` so a string that parses as JSON is validated as that value instead. */
function fromJsonString<S extends z.ZodType>(schema: S) {
  return z.preprocess((value) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value) as unknown;
    } catch {
      // Left as a string: the schema then rejects it, naming the argument.
      return value;
    }
  }, schema);
}

/** A numeric string as its number; anything else, `""` included, is left for the schema to judge. */
const fromNumericString = (value: unknown) => {
  if (typeof value !== "string" || value.trim() === "") return value;
  const n = Number(value);
  return Number.isFinite(n) ? n : value;
};

/**
 * Integer that may arrive as a numeric string (`"42"` → 42). Only a numeric string is converted:
 * `z.coerce.number()` alone would read `""`, `null` and `true` as 0 or 1 without a word.
 */
export const CoercedInt = (): z.ZodType<number> => z.preprocess(fromNumericString, z.number().int());

/**
 * A number or a name: an integer, in either form, as the number (as {@link CoercedInt} reads it), any
 * other non-empty string as it is. Converted after validation: a preprocess inside a union drops the
 * parameter from the listed `required`.
 */
export const CoercedIntOrString = () =>
  z.union([z.number().int(), z.string().min(1)]).transform((value) => {
    const n = fromNumericString(value);
    return typeof n === "number" && Number.isInteger(n) ? n : value;
  });

/** Number that may arrive as a numeric string (`"4.5"` → 4.5), converted as {@link CoercedInt} is. */
export const CoercedNumber = (): z.ZodType<number> => z.preprocess(fromNumericString, z.number());

/**
 * String of a Field that `""` clears. Two double-quote characters are read as `""`: a model that
 * means "empty" sometimes sends it JSON-encoded, and it would be stored as text (#898).
 */
export const ClearableString = (): z.ZodType<string> =>
  z.preprocess((value) => (value === '""' ? "" : value), z.string());

/** Array that may arrive as a JSON string (`'["a","b"]'` → `["a", "b"]`), within `size` when given. */
export function jsonArray<T extends z.ZodType>(item: T, size?: { min: number; max: number }) {
  return fromJsonString(size ? z.array(item).min(size.min).max(size.max) : z.array(item));
}

/** Open-keyed object that may arrive as a JSON string (`'{"a":"b"}'` → `{ a: "b" }`). */
export function jsonRecord<V extends z.ZodType>(value: V) {
  return fromJsonString(z.record(z.string(), value));
}

const TRUTHY = new Set(["1", "true", "yes", "on"]);
const FALSY = new Set(["0", "false", "no", "off", ""]);

/** Boolean that may arrive as a word: `"false"`, `"0"`, `"no"`, `"off"` and `""` are false. */
export const CoercedBool = (): z.ZodType<boolean> =>
  z.preprocess((value) => {
    if (typeof value === "number") return value !== 0;
    if (typeof value !== "string") return value;
    const word = value.trim().toLowerCase();
    if (TRUTHY.has(word)) return true;
    // Unknown words stay strings, so z.boolean() rejects them.
    return FALSY.has(word) ? false : value;
  }, z.boolean());

/** The words a tool puts around a Limit's range in its description: "{before}, {range}. {after}". */
export interface LimitWords {
  before: string;
  after: string;
}

// "up to" when the floor is the obvious one (0 or 1); a higher floor is part of the range (#426)
const rangeWords = ({ max, default: def, min }: Limit): string =>
  `${min > 1 ? `${min} to` : "up to"} ${max}; default ${def}`;

/** `true` means the thumbnail and `false` no cover; a client may send either as a string (#474). */
const fromFlag = (value: unknown) => {
  if (value === true || value === "true") return "thumbnail";
  return value === false || value === "false" ? undefined : value;
};

/** The cover size argument: one of the two names, or a boolean in either form. */
export const CoercedCoverSize = () => z.preprocess(fromFlag, z.enum(["thumbnail", "large"]).optional()).optional();

/**
 * Page size from a domain {@link Limit}: coerced to an integer and clamped down to `max`; `default`
 * when omitted, unreadable or below `min` (a value below it is a sloppy client, not a request for
 * fewer results). `min` 0 lets a tool take `limit: 0` as "only the count". With `words`, the
 * description is written around the Limit's range; without, the tool describes it itself.
 */
export function limitParam(limit: Limit, words?: LimitWords) {
  const { max, default: def, min } = limit;
  const schema = z
    .preprocess((value) => {
      const n = value === undefined || value === null || value === "" ? Number.NaN : Math.trunc(Number(value));
      return !Number.isFinite(n) || n < min ? def : Math.min(max, n);
    }, z.number().int())
    .default(def);
  return words ? schema.describe(`${words.before}, ${rangeWords(limit)}. ${words.after}`) : schema;
}
