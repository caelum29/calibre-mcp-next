// The Cursor of calibre_list_category_items (GLOSSARY: Cursor, #182): an opaque token for the next page
// of one Category, bound to its Library, Category and sort, so it pages that list and nothing else. Not
// signed: a forged offset only pages the same list, which the caller could ask for anyway. Pure.
import { fromBase64Url, toBase64Url } from "../kernel/base64url.js";
import type { JsonObject } from "../kernel/json.js";
import { CATEGORY_SORTS, type CategorySort } from "./category.js";

/** Where the next page of one Category starts, and which list it belongs to. */
export interface CategoryItemsPosition {
  libraryId: string;
  /** The Category's lookup name. */
  category: string;
  sort: CategorySort;
  offset: number;
}

/** Bump when the token's shape changes: older tokens are then refused, never misread. */
const VERSION = 1;
/** Tells this token from another tool's, which share base64url over JSON. */
const KIND = "category_items";

/** The token for `position`. */
export function encodeCategoryCursor(position: CategoryItemsPosition): string {
  const { libraryId: l, category: c, sort: s, offset: o } = position;
  return toBase64Url(JSON.stringify({ v: VERSION, k: KIND, l, c, s, o }));
}

/** The position a token names, or undefined for anything this server did not issue. */
export function decodeCategoryCursor(token: string): CategoryItemsPosition | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromBase64Url(token));
  } catch {
    return undefined;
  }
  return positionOf(parsed);
}

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;

const isSort = (value: unknown): value is CategorySort => CATEGORY_SORTS.some((sort) => sort === value);

function positionOf(value: unknown): CategoryItemsPosition | undefined {
  if (!isRecord(value) || value["v"] !== VERSION || value["k"] !== KIND) return undefined;
  const { l, c, s, o } = value;
  if (typeof l !== "string" || typeof c !== "string" || !isSort(s) || !isCount(o)) return undefined;
  return { libraryId: l, category: c, sort: s, offset: o };
}
