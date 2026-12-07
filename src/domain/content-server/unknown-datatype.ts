// A custom column whose datatype is not one Calibre gives today (#430): the Content Server adapter
// reads it as text and writes this Server log event, so a datatype Calibre adds later is noticed.

/** One custom column with a datatype this server does not know, in one Library. */
export interface UnknownDatatype {
  libraryId: string;
  /** The column's lookup name with its `#` (`#place`). */
  column: string;
  /** Calibre's name for the datatype, as it gave it. */
  datatype: string;
}
