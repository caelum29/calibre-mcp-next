// The Test library's custom columns (#397, docs/test-library.md "Custom columns"), as the HTTP
// adapter reads them from /ajax/book: every Book carries every column, in lookup-name order, with
// Calibre's own value for an unset one (`null`, and `"None"` for a date).
import type { CustomField } from "../../src/domain/book/book.js";

type FieldValue = CustomField["value"];

/** The columns in the order the adapter gives them: key, heading, datatype. */
const COLUMNS = [
  ["#label", "Label", "composite"],
  ["#my_rating", "My rating", "rating"],
  ["#owned", "Owned", "bool"],
  ["#price", "Price", "float"],
  ["#progress", "Progress", "int"],
  ["#read", "Read", "datetime"],
  ["#reading_list", "Reading list", "series"],
  ["#review", "Review", "comments"],
  ["#shelf", "Shelf", "text"],
  ["#status", "Status", "enumeration"],
] as const;

type Key = (typeof COLUMNS)[number][0];

// an unset date is the string "None" in /ajax/book
const unset = (datatype: string): FieldValue => (datatype === "datetime" ? "None" : null);

/** The values each Book has, by id; a Book that is not listed has none. A custom rating is Calibre's 0–10. */
const VALUES = new Map<number, Partial<Record<Key, FieldValue>>>([
  [
    3,
    {
      "#my_rating": 9,
      "#owned": true,
      "#price": 9.99,
      "#progress": 307,
      "#read": "2026-01-14T22:00:00+00:00",
      "#reading_list": "Classics",
      "#review": "Holmes at his best.",
      "#shelf": "Detective shelf",
      "#status": "done",
    },
  ],
  [5, { "#shelf": "Полка поэзии" }],
  [
    8,
    {
      "#my_rating": 10,
      "#owned": false,
      "#price": 4.5,
      "#progress": 120,
      "#read": "2025-11-01T22:00:00+00:00",
      "#reading_list": "Classics",
      "#review": "Re-read the Netherfield ball.",
      "#status": "reading",
    },
  ],
  [10, { "#shelf": "Detective shelf" }],
  [11, { "#shelf": "Quarantine" }],
  [
    12,
    {
      "#my_rating": 6,
      "#owned": true,
      "#price": 0,
      "#progress": 0,
      "#read": "2026-02-28T22:00:00+00:00",
      "#reading_list": "Maths",
      "#review": "Dense but clear; do the exercises.",
      "#status": "to read",
    },
  ],
]);

/** The custom columns of Test library Book `id`, whose title `#label` (`{title} ({#status})`) is built from. */
export function testLibraryColumns(id: number, title: string): CustomField[] {
  const values = VALUES.get(id) ?? {};
  const label = `${title} (${values["#status"] ?? ""})`;
  return COLUMNS.map(([key, name, datatype]) => ({
    key,
    name,
    datatype,
    value: key === "#label" ? label : (values[key] ?? unset(datatype)),
  }));
}
