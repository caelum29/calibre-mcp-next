// How long a Format download may take in all, retries included, per kind of caller (ADR-0063). Besides its total, a
// download ends after a gap without a byte, so these only bound a file that keeps arriving. Pure.

/** A read of a Book's text: a large file over a slow link gets as long as the client's 60 s leave room for. */
export const BOOK_TEXT_DOWNLOAD_MS = 45_000;

/**
 * The ISBN scan, the metadata lookup, the no_text check and a merge, which do more than the download in one call. The
 * no_text check starts its last Book up to 20 s into a call, so a longer download would pass the client's 60 s more often.
 */
export const SIDE_DOWNLOAD_MS = 25_000;
