// The Passages of one Book text, as calibre_search_in_book reports them. Stub for #23.
import type { Passage, PassageMode } from "./passages.js";
import type { UntrustedFence } from "./untrusted-fence.js";

export type BookPassages = {
  libraryId: string;
  bookId: number;
  format: string;
  query: string;
  mode: PassageMode;
  /** How many matches were found, up to MAX_MATCHES. */
  total: number;
  /** True when there were more than MAX_MATCHES. */
  more: boolean;
  totalChars: number;
  passages: Passage[];
  /** What to try when nothing matched; null otherwise. */
  hint: string | null;
};

export function formatBookPassages(_found: BookPassages, _fence: UntrustedFence, _maxLimit: number): string {
  return "";
}
