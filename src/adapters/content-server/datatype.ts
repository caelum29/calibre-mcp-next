// Calibre's datatype of a custom column, read into the closed set this server knows (#430), so the
// compiler finds every place that branches on one. A datatype Calibre adds later reads as text, as
// its value shows, and the Server log names it once per Library and column.
import { isCalibreDatatype, type CalibreDatatype } from "../../domain/book/field-display.js";
import type { UnknownDatatype } from "../../domain/content-server/unknown-datatype.js";

/** Reads Calibre's name for the datatype of the custom column `column` (`#shelf`). */
export type ReadDatatype = (column: string, datatype: string) => CalibreDatatype;

/** A datatype Calibre gives today as it is; one it adds later as text, unreported. */
export const asTextIfUnknown: ReadDatatype = (_column, datatype) => (isCalibreDatatype(datatype) ? datatype : "text");

/**
 * A reader per Library that reports each column of an unknown datatype to `report` once: a page of
 * Books carries the column in every Book, and one record says all there is to say.
 */
export function datatypeReader(report: (event: UnknownDatatype) => void): (libraryId: string) => ReadDatatype {
  const reported = new Set<string>();
  return (libraryId) => (column, datatype) => {
    const key = JSON.stringify([libraryId, column, datatype]);
    if (!isCalibreDatatype(datatype) && !reported.has(key)) {
      reported.add(key);
      report({ libraryId, column, datatype });
    }
    return asTextIfUnknown(column, datatype);
  };
}
