// The text of an ISBN finding (ADR-0010): what calibre_find_isbn shows the model, every fact of its
// structuredContent included, since some clients show only the text. The snippets are Book text,
// so each sits inside the result's Untrusted fence. Pure.
import { ISBN_SCAN_PAGES, ISBN_SCAN_TIMEOUT_MS } from "../book/file-probe.js";
import { fenceLongWithLegend } from "../book-text/long-value.js";
import { UNTRUSTED_FENCE_LEGEND, type UntrustedFence } from "../book-text/untrusted-fence.js";
import { WRITES_OFF_NOTE } from "./check-run-text.js";
import type { IsbnFinding } from "./isbn-finding.js";

/** The line that says a proposal needs the Write gate; null when there is nothing to apply or writes are on. */
export const writesOffNoteOf = ({ outcome, writesOff }: IsbnFinding): string | null =>
  outcome === "proposal" && writesOff ? WRITES_OFF_NOTE : null;

/** What each outcome tells the model to do next. */
function outcomeLine(finding: IsbnFinding): string {
  const { outcome, bookId, proposal, format } = finding;
  switch (outcome) {
    case "proposal":
      return `Outcome: proposal. Apply: calibre_update_book with book_id ${bookId}, identifiers ${JSON.stringify(proposal?.changes.identifiers)}.`;
    case "ambiguous":
      return "Outcome: ambiguous. The text prints more than one ISBN, so there is no proposal: pick the right one by its snippet, or look the Book up online with calibre_lookup_metadata.";
    case "already_stored":
      return "Outcome: already_stored. The Book already stores the ISBN its text prints: nothing to change.";
    case "no_isbn_in_text":
      return `Outcome: no_isbn_in_text. No ISBN is printed in the text that was read (the first ${ISBN_SCAN_PAGES.first} and last ${ISBN_SCAN_PAGES.last} pages of a PDF, the whole of any other Format).`;
    case "no_text_layer":
      return `Outcome: no_text_layer. The ${format} file has no text layer to read (a scanned PDF has none; Calibre has no OCR), so no ISBN could be found.`;
    case "no_readable_format":
      return "Outcome: no_readable_format. The Book has no Format this server can read the text of, so no ISBN could be found.";
    case "out_of_time":
      return `Outcome: out_of_time. Reading the text took longer than ${ISBN_SCAN_TIMEOUT_MS / 1000} seconds, so no ISBN could be found: try again, or read the ISBN off the copyright page.`;
  }
}

/** The finding as the model reads it, its snippets inside `fence`. */
export function formatIsbnFinding(finding: IsbnFinding, fence: UntrustedFence): string {
  const { bookId, title, libraryId, format, storedIsbn, candidates } = finding;
  const long = fenceLongWithLegend((text) => fence.wrap(text));
  const where = `Book ${bookId} "${long.fenceLong(title)}" (Library ${libraryId}${format === null ? "" : `, ${format}`})`;
  const note = writesOffNoteOf(finding);
  return [
    `${where}: ${candidates.length === 1 ? "1 ISBN candidate" : `${candidates.length} ISBN candidates`} in the text.`,
    ...(storedIsbn === null ? [] : [`Stored ISBN: ${long.fenceLong(storedIsbn)}.`]),
    ...(candidates.length === 0 ? long.legend() : [UNTRUSTED_FENCE_LEGEND]),
    ...candidates.map(
      (c, i) => `${i + 1}. ${c.isbn} (${c.labeled ? 'after an "ISBN" label' : "no label"}):\n${fence.wrap(c.snippet)}`,
    ),
    outcomeLine(finding),
    ...(note === null ? [] : [note]),
  ].join("\n");
}
