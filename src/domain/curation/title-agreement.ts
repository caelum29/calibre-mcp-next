// Whether two titles name the same Book (calibre-mcp #198): the check that catches an ISBN of another Book.
// Ported from calibre-mcp src/domain/enrich/proposal.ts (ADR-0017). Pure.
import { foldAccents } from "../book/normalize.js";

// Two shared significant words = same book unless one title is a subset of the other.
const MIN_SHARED_WORDS = 2;
// Function words carry no title identity; counting them would inflate or dilute the overlap.
const STOP_WORDS = new Set(
  // EN, then RU
  ["the", "a", "an", "of", "and", "for", "in", "on", "to", "with", "и", "в", "на", "для", "с", "по"],
);

/** Significant title words: accent/case/punctuation-insensitive, EN/RU stop-words dropped. */
function titleWords(title: string): Set<string> {
  const words = foldAccents(title.toLowerCase())
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((w) => w && !STOP_WORDS.has(w));
  return new Set(words);
}

function isSubset(small: Set<string>, big: Set<string>): boolean {
  for (const w of small) if (!big.has(w)) return false;
  return true;
}

/**
 * True if two titles plausibly name the same book: one title's significant words are a subset
 * of the other's (subtitle / edition suffix), or they share at least 2 significant words. A
 * single shared word is often generic ("Python") and two different books can share it (#198).
 */
export function titlesAgree(a: string, b: string): boolean {
  const wa = titleWords(a);
  const wb = titleWords(b);
  const [small, big] = wa.size <= wb.size ? [wa, wb] : [wb, wa];
  if (small.size === 0) return true; // nothing to compare → no evidence of a mismatch
  if (isSubset(small, big)) return true;
  let shared = 0;
  for (const w of small) if (big.has(w)) shared++;
  return shared >= MIN_SHARED_WORDS;
}
