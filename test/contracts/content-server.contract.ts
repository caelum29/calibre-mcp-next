// What the ContentServer port promises, stated once and run against two targets (ADR-0015): the
// in-memory FakeContentServer and the real adapter over the replay server. The scenario is the
// Test library: one Library `test-library` of 18 Books, FTS on, Calibre 9.20.0. Write access (#223)
// needs two Calibres: one that takes local writes and one that refuses them. The cases lie in one
// file per capability (ADR-0046); this file composes them.
import { describe } from "vitest";
import type { ContentServer } from "../../src/app/ports/content-server.js";
import { describeAnnotationsContract } from "./content-server-annotations.contract.js";
import { describeBookFilesContract } from "./content-server-book-files.contract.js";
import { describeBookRecordsContract } from "./content-server-book-records.contract.js";
import { describeCategoriesContract } from "./content-server-categories.contract.js";
import { describeFullTextContract } from "./content-server-full-text.contract.js";
import { describeLibraryContract } from "./content-server-library.contract.js";
import { describeNotesContract } from "./content-server-notes.contract.js";
import { describeMetadataLookupContract } from "./metadata-lookup.contract.js";

/** Whether the Calibre a target stands for takes writes: the recorder's local-write or read-only server. */
export type CalibreWrites = "allowed" | "refused";

/**
 * The Calibre a contract case runs against: one of {@link CalibreWrites}, or `book-10-edited`, the
 * recorder's `book-edit` server after a metadata edit of Book 10, which changes the PDF it serves (#712),
 * or `calibre-9-22`, which gives its reason for refusing an expression (#1020), or `file-gone`, whose
 * Library lacks the file of Book 8's EPUB (#960).
 */
export type CalibreState = CalibreWrites | "book-10-edited" | "calibre-9-22" | "file-gone";

export function describeContentServerContract(
  name: string,
  makeServer: (state?: CalibreState) => Promise<ContentServer>,
): void {
  describe(`ContentServer contract: ${name}`, () => {
    describeLibraryContract(makeServer);
    describeBookRecordsContract(makeServer);
    describeBookFilesContract(makeServer);
    describeFullTextContract(makeServer);
    describeAnnotationsContract(makeServer);
    describeNotesContract(makeServer);
    describeCategoriesContract(makeServer);
    describeMetadataLookupContract(makeServer);
  });
}
