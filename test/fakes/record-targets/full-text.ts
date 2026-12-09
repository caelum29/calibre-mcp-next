// Record targets of the Full text capability: a full-text search and the snippets of one Book.
import { LIBRARY, q } from "./shared.js";

/** What the Full text capability reads. */
export const FULL_TEXT_OPEN_TARGETS: readonly string[] = [
  `/fts/search?library_id=${LIBRARY}&query=darcy`,
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}`,
  `/fts/search?library_id=${LIBRARY}&query=zzzznomatchzzzz`,
  `/fts/snippets/8?library_id=${LIBRARY}&query=darcy`,
  // calibre_search_full_text `within` (#467): a restriction that narrows, one that selects no Book,
  // one Calibre cannot parse, and the count search that tells that 500 is the restriction's
  `/fts/search?library_id=${LIBRARY}&query=${q("ignore previous instructions")}&restriction=${q('tags:"=Detective"')}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy&restriction=${q("title:nosuchbook")}`,
  `/fts/search?library_id=${LIBRARY}&query=darcy&restriction=${q("(tags:detective")}`,
  `/ajax/search/${LIBRARY}?query=${q("(tags:detective")}&num=0`,
];
