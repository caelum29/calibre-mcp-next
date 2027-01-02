// Record targets of the Book files capability: the cover thumbnail, a Book's Data files, a Format file and
// byte ranges of one.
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
  // calibre_get_book's large cover image (#474)
  `/get/thumb/8/${LIBRARY}?sz=600x800`,
  // a Book merge copies a Source Book's cover whole (#493); Book 21's is the smallest
  `/get/cover/21/${LIBRARY}`,
  // Book text (#20): a Format file, downloaded to convert it locally (ADR-0004).
  FORMAT_FILE,
];

/** Book 10's PDF: 1,979,583 bytes as `/get` serves it, its metadata written in (#712). */
const PDF_10 = `/get/PDF/10/${LIBRARY}`;

/** A byte-range GET of Book 10's PDF on the `book-edit` server. */
const pdfRange = (range: string): WriteTarget => ({ method: "GET", target: PDF_10, range, server: "book-edit" });

/**
 * The probe of #712 (ADR-0051), on a server of its own so no other write changes Book 10 first: the
 * first bytes, a range inside them, a middle range, the last bytes, a range that runs past the end, one
 * that starts at the end and one far past it (Calibre's 416), the answer without a Range header (as a HEAD, so the 2 MB file
 * stays out of the repository), then a tag set on Book 10 and the first bytes again, whose version and
 * size change. The edit and the range after it are tagged by server: no other test sees the edited file.
 */
export const FORMAT_RANGE_TARGETS: readonly WriteTarget[] = [
  pdfRange("bytes=0-1023"),
  pdfRange("bytes=512-1023"),
  pdfRange("bytes=1000000-1001023"),
  pdfRange("bytes=1978559-1979582"),
  pdfRange("bytes=1979000-1980023"),
  pdfRange("bytes=1979583-1980606"),
  pdfRange("bytes=5000000-5001023"),
  { method: "HEAD", target: PDF_10, server: "book-edit" },
  {
    method: "POST",
    target: `/cdb/set-fields/10/${LIBRARY}`,
    body: { json: { changes: { tags: ["Probe"] }, loaded_book_ids: [10] } },
    server: "book-edit",
    taggedByServer: true,
  },
  { ...pdfRange("bytes=0-1023"), taggedByServer: true },
];

/** The file of Book 8's EPUB inside the Library: the `missing-file` server's copy lacks it. */
export const MISSING_FILE = "Jane Austen/Pride and Prejudice (8)/Pride and Prejudice - Jane Austen.epub";

const onMissingFile = (target: string, range?: string): WriteTarget => ({
  method: "GET",
  target,
  ...(range && { range }),
  server: "missing-file",
  taggedByServer: true,
});

/**
 * Calibre's 404s of a Format download (#960): a file gone from the disk, whole and as a range, then a Format
 * the Book does not list and a Book the Library does not have.
 */
export const MISSING_FILE_TARGETS: readonly WriteTarget[] = [
  onMissingFile(`/get/EPUB/8/${LIBRARY}`),
  onMissingFile(`/get/EPUB/8/${LIBRARY}`, "bytes=0-1023"),
  onMissingFile(`/get/PDF/3/${LIBRARY}`),
  onMissingFile(`/get/EPUB/999/${LIBRARY}`),
];

/** The Data files of Books 12 and 8, read where Calibre refuses writes. */
export const DATA_FILE_WRITE_TARGETS: readonly WriteTarget[] = [
  // book_as_json: data_files and items_with_notes, which /ajax/book leaves out
  readWithoutWriteAccess(`/interface-data/book-metadata/12?library_id=${LIBRARY}`),
  readWithoutWriteAccess(`/interface-data/book-metadata/8?library_id=${LIBRARY}`),
];
