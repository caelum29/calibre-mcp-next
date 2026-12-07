// A Custom column (GLOSSARY): a Field the Library's owner added in Calibre, as the Content Server's
// field metadata describes it. The set differs between Libraries, so calibre_list_libraries lists
// each Library's, and the model learns which `#name`s it may write in a query (#399). Pure data.
import type { CalibreDatatype } from "../book/field-display.js";

/** One Custom column of a Library. Heading and description are the owner's free text. */
export interface CustomColumn {
  /** The lookup name with its `#` (`#progress`): how a search or a sort names it. */
  key: string;
  /** The type as Calibre names it: `int`, `datetime`, `rating`, `comments`, `composite`, …; one it adds later reads as text (#430). */
  datatype: CalibreDatatype;
  /** The heading the owner gave it (`Progress`). */
  name: string;
  /** The Description the owner set in Calibre's "Create column" dialog; absent when none is set. */
  description?: string;
}
