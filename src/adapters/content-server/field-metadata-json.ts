// A Library's Custom columns from the `field_metadata` of `/interface-data/init` (#399). Calibre
// marks the columns the owner added `is_custom`; a series-like column's `#…_index` companion is not
// one, so it is left out. The Description lives in `display.description`, "" when none is set. The
// datatype is read by `readDatatype` (#430). Every entry names the `search_terms` that mean it (#464).
import type { JsonObject } from "../../domain/kernel/json.js";
import type { CustomColumn } from "../../domain/library/custom-column.js";
import { asTextIfUnknown, type ReadDatatype } from "./datatype.js";

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldMetadataOf = (json: unknown): JsonObject | undefined => {
  const metadata = isRecord(json) ? json["field_metadata"] : undefined;
  return isRecord(metadata) ? metadata : undefined;
};

/** One field_metadata entry as a Custom column; undefined for a built-in Field or an unreadable entry. */
function columnOf(key: string, entry: unknown, readDatatype: ReadDatatype): CustomColumn | undefined {
  if (!isRecord(entry) || entry["is_custom"] !== true) return undefined;
  const { datatype, name, display } = entry;
  if (typeof datatype !== "string" || typeof name !== "string") return undefined;
  const description = isRecord(display) ? display["description"] : undefined;
  return {
    key,
    datatype: readDatatype(key, datatype),
    name,
    ...(typeof description === "string" && description !== "" && { description }),
  };
}

/** The Custom columns of an `/interface-data/init` answer, in Calibre's order; undefined when it has no field_metadata. */
export function parseCustomColumns(
  json: unknown,
  readDatatype: ReadDatatype = asTextIfUnknown,
): CustomColumn[] | undefined {
  const metadata = fieldMetadataOf(json);
  if (!metadata) return undefined;
  return Object.entries(metadata).flatMap(([key, entry]) => columnOf(key, entry, readDatatype) ?? []);
}

const termsOf = (entry: unknown): string[] => {
  const terms = isRecord(entry) ? entry["search_terms"] : undefined;
  return Array.isArray(terms) ? terms.filter((term): term is string => typeof term === "string") : [];
};

/** The search terms of an `/interface-data/init` answer; undefined when it has no field_metadata. */
export function parseSearchTerms(json: unknown): string[] | undefined {
  const metadata = fieldMetadataOf(json);
  return metadata ? Object.values(metadata).flatMap(termsOf) : undefined;
}
