// Record targets of a Book's Comments written through set-fields (#514, grill #477, ADR-0045): each
// value kind on a Book of its own, on the built-in `comments` and on the custom `html` column `#review`,
// each followed by the Book's /ajax/book, which is what a read-back sees.
import { PROBE_EPUB } from "./writes.js";
import { LIBRARY, type WriteTarget } from "./shared.js";

/** One kind of value: its name in docs/test-library.md, what is sent, and the value a clear starts from. */
interface CommentCase {
  name: string;
  sent: string;
  /** A value written first, so that the write clears Comments a Book holds. */
  before?: string;
}

const BEFORE = "<p>before</p>";

/** The probe's kinds, in the order their Books are added. */
export const COMMENT_CASES: readonly CommentCase[] = [
  { name: "html", sent: "<p>A <b>bold</b> claim.</p>" },
  { name: "script", sent: "<p>x</p><script>alert(1)</script>" },
  { name: "plain", sent: "Plain text with no tag." },
  { name: "padded", sent: "  <p>padded</p>\n  " },
  { name: "entity html", sent: "<p>Fish &amp; chips&nbsp;now</p>" },
  { name: "entity plain", sent: "Fish &amp; chips&nbsp;now" },
  { name: "empty", sent: "", before: BEFORE },
  { name: "blank", sent: "   \n ", before: BEFORE },
  { name: "empty, no Comments", sent: "" },
];

/** The two columns the probe writes: the built-in `comments` and the Test library's `html` column. */
export const COMMENT_COLUMNS = ["comments", "#review"] as const;

/**
 * The id of the first probe Book: the recorder's copy has Books 3 to 21, and Book 22, which the edit
 * story added and deleted, is not reused. Calibre numbers each Book it adds from there.
 */
export const FIRST_PROBE_BOOK = 23;
// `add-book/<job id>/<add duplicates>/<file name>`: Calibre echoes the job id, so each add has its own; 1 to 3 are the edit story's
export const FIRST_JOB = 10;

const setFields = (book: number, column: string, value: string): WriteTarget => ({
  method: "POST",
  target: `/cdb/set-fields/${book}/${LIBRARY}`,
  body: { json: { changes: { [column]: value }, loaded_book_ids: [book] } },
});

/** The writes of one case: a new Book, the value it holds before a clear, the write, and the read-back. */
function caseTargets(column: string, { sent, before }: CommentCase, index: number): WriteTarget[] {
  const book = FIRST_PROBE_BOOK + index;
  return [
    // duplicates allowed: the Book is the edit story's probe EPUB again, with no Comments
    {
      method: "POST",
      target: `/cdb/add-book/${FIRST_JOB + index}/y/write-probe.epub/${LIBRARY}`,
      body: { bytes: PROBE_EPUB },
    },
    ...(before === undefined ? [] : [setFields(book, column, before)]),
    setFields(book, column, sent),
    // each Book is read once: a recording is named by its target alone
    { method: "GET", target: `/ajax/book/${book}/${LIBRARY}` },
  ];
}

/**
 * What Calibre answers to a Comments write, and what `/ajax/book` shows after (#514). They come after
 * the other writes of the local-write server, so that no recording before them sees these Books.
 */
export const COMMENT_TARGETS: readonly WriteTarget[] = COMMENT_COLUMNS.flatMap((column, columnIndex) =>
  COMMENT_CASES.flatMap((commentCase, caseIndex) =>
    caseTargets(column, commentCase, columnIndex * COMMENT_CASES.length + caseIndex),
  ),
);
