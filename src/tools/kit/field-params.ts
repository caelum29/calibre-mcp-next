// The Field parameters calibre_update_book and calibre_update_books share (#246): one wire name and
// one value rule per Field, so a value one tool takes the other takes too, and their mapping to the
// use-cases' FieldEdits. Each tool gives the descriptions that fit it. The Field edit rules
// (src/domain/write/field-edit-rules.ts) check the values both tools take, before any read (#278).
import { z } from "zod";
import type { FieldEdits } from "../../domain/write/book-update.js";
import { ClearableString, CoercedNumber, jsonArray, jsonRecord } from "./coerce.js";

const nameList = () => jsonArray(z.string().min(1)).optional();

/** Each Field's parameter schema under its wire name (ADR-0008), without a description. */
export const FIELD_PARAMS = {
  title: z.string().min(1).optional(),
  authors: nameList(),
  // an empty tag is dropped by the Field edit rules, as Calibre drops it (#278)
  tags: jsonArray(z.string()).optional(),
  series: ClearableString().optional(),
  series_index: CoercedNumber().optional(),
  rating: CoercedNumber().pipe(z.number().min(0).max(5)).optional(),
  publisher: ClearableString().optional(),
  pubdate: ClearableString().optional(),
  languages: nameList(),
  identifiers: jsonRecord(z.string().min(1).nullable()).optional(),
  custom_fields: jsonRecord(z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])).optional(),
  // HTML, sanitised by the Field edit rules; "" or whitespace clears the Comments (ADR-0049)
  comments: ClearableString().optional(),
};

/** What the Field parameters of a call hold, by wire name. */
export type FieldParams = { [K in keyof typeof FIELD_PARAMS]?: z.infer<(typeof FIELD_PARAMS)[K]> };

/** The descriptions both tools give a Field the same way. */
export const SHARED_FIELD_TEXT = {
  series: 'Series name; "" removes the Book from its series.',
  rating: "Stars, 0 to 5 in half steps; 0 clears it.",
  publisher: 'Publisher; "" clears it.',
  pubdate:
    'Publication date: a day (2020-05-17), a year (2020) or year-month (2020-05) meaning its first day, or an ISO date-time (2020-05-17T10:00:00Z). "" clears it.',
  languages: "All languages, as English names or ISO 639 codes (Ukrainian, uk, ukr); replaces the list.",
  custom_fields:
    'Custom columns by lookup name with its # ({"#shelf": "Desk"}), as calibre_get_book lists them; null clears one.',
} as const;

/** The Field edits a call's parameters name, camelCase for the use-cases (ADR-0008, *Wire names*). */
export function fieldEditsOf(input: FieldParams): FieldEdits {
  return {
    title: input.title,
    authors: input.authors,
    tags: input.tags,
    series: input.series,
    seriesIndex: input.series_index,
    rating: input.rating,
    publisher: input.publisher,
    pubdate: input.pubdate,
    languages: input.languages,
    identifiers: input.identifiers,
    customFields: input.custom_fields,
    comments: input.comments,
  };
}
