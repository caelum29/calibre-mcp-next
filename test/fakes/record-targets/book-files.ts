// Record targets of the Book files capability: the cover thumbnail, a Book's Data files and a Format file.
import { BOOK_IDS, LIBRARY, q, readWithoutWriteAccess, type WriteTarget } from "./shared.js";

/** A Format file, downloaded to convert it locally (ADR-0004, #20). */
export const FORMAT_FILE = `/get/EPUB/3/${LIBRARY}`;

/** What the Book files capability reads. */
export const BOOK_FILE_OPEN_TARGETS: readonly string[] = [
  // calibre_get_book (#183): whether each Book has a cover, as the adapter asks, and the Data files of
  // the Books #177 did not read
  ...BOOK_IDS.map((id) => `/ajax/search/${LIBRARY}?query=${q(`id:${id} and cover:false`)}&num=0`),
  ...BOOK_IDS.flatMap((id) =>
    id === 8 || id === 12 ? [] : [`/interface-data/book-metadata/${id}?library_id=${LIBRARY}`],
  ),
  `/get/thumb/8/${LIBRARY}?sz=268x356`,
  `/get/thumb/9/${LIBRARY}?sz=268x356`,
  // Book text (#20): a Format file, downloaded to convert it locally (ADR-0004).
  FORMAT_FILE,
];

/** The Data files of Books 12 and 8, read where Calibre refuses writes: book_as_json, which /ajax/book leaves out. */
export const DATA_FILE_WRITE_TARGETS: readonly WriteTarget[] = [
  // book_as_json: data_files and items_with_notes, which /ajax/book leaves out
  readWithoutWriteAccess(`/interface-data/book-metadata/12?library_id=${LIBRARY}`),
  readWithoutWriteAccess(`/interface-data/book-metadata/8?library_id=${LIBRARY}`),
];
