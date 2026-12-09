// Record targets of the Metadata lookup capability: Calibre's metadata downloads (#457), on a server of their own.
import { LIBRARY, type WriteServer, type WriteTarget } from "./shared.js";

/** A metadata lookup by ISBN alone, for Book 14 (SICP), whose ISBN the Test library holds (#457). */
export const LOOKUP_BY_ISBN = { identifiers: { isbn: "9780262510875" } };
/** A metadata lookup by title and author, for Book 12 (#457). */
export const LOOKUP_BY_TITLE = { title: "Discrete Mathematics: An Open Introduction", authors: ["Oscar Levin"] };
/** A metadata lookup no source can answer, for Book 9 (#457). */
export const LOOKUP_NOTHING = { title: "Qzxv Wplkj Nonexistent Volume", authors: ["Xyzzy Plughson"] };
/** A fourth lookup while three run: Calibre refuses it with 429 (#457). */
export const LOOKUP_TOO_MANY = { title: "Pride and Prejudice", authors: ["Jane Austen"] };
/** A lookup aborted at once, for Book 10 (#457). */
export const LOOKUP_ABORTED = { title: "The Memoirs of Sherlock Holmes", authors: ["Arthur Conan Doyle"] };
/** A lookup where Calibre refuses writes, for Book 4 (#457). */
export const LOOKUP_REFUSED = { title: "The Federalist Papers", authors: ["Alexander Hamilton"] };

/** What a metadata lookup asks Calibre's sources for, as the recorder sends it. */
interface LookupBody {
  title?: string;
  authors?: string[];
  identifiers?: Record<string, string>;
}

const startLookup = (bookId: number, query: LookupBody, server?: WriteServer): WriteTarget => ({
  method: "POST",
  target: `/metadata-download/start/${bookId}/${LIBRARY}`,
  body: { json: query },
  ...(server && { server }),
});
const lookupStatus = (jobId: number, query = ""): WriteTarget => ({
  method: "POST",
  target: `/metadata-download/status/${jobId}/${LIBRARY}${query}`,
  server: "metadata-download",
});

/**
 * Calibre's metadata lookups (#457, Calibre 9.19+) on a server of their own, so its jobs are numbered
 * 0, 1, 2 and 3 in this order: three lookups started together, a fourth refused while they run, each
 * read until it ends, one aborted at once and asked for again, and one for a Book the Library lacks.
 * Calibre forgets a lookup once its results are read. The refusal without write access runs on the
 * read-only server.
 */
export const LOOKUP_TARGETS: readonly WriteTarget[] = [
  startLookup(14, LOOKUP_BY_ISBN, "metadata-download"),
  startLookup(12, LOOKUP_BY_TITLE, "metadata-download"),
  startLookup(9, LOOKUP_NOTHING, "metadata-download"),
  startLookup(8, LOOKUP_TOO_MANY, "metadata-download"),
  { ...lookupStatus(0), pollWhileRunning: true },
  { ...lookupStatus(1), pollWhileRunning: true },
  { ...lookupStatus(2), pollWhileRunning: true },
  startLookup(10, LOOKUP_ABORTED, "metadata-download"),
  lookupStatus(3, "?abort=1"),
  lookupStatus(3),
  startLookup(99, LOOKUP_BY_TITLE, "metadata-download"),
  startLookup(4, LOOKUP_REFUSED, "read-only"),
];
