// Ports of the matching adapters (src/adapters/matching/): a time-limited regex scanner and a
// stemmer, the text matching that needs something outside the pure domain.
import type { Result } from "../../domain/kernel/result.js";
import type { TextMatch } from "../../domain/passages/passages.js";
import type { PatternTimeout, SafeRegex } from "../../domain/passages/safe-regex.js";

/** Up to `maxMatches` matches of a regex in a text, and whether there were more. */
export interface RegexScan {
  matches: TextMatch[];
  more: boolean;
}

/**
 * Runs a user's regex over a Book text under a time limit, so no pattern can stall the server
 * (calibre-mcp #637). Only patterns from compileSafeRegex reach it.
 */
export interface RegexScanner {
  scan(regex: SafeRegex, text: string, maxMatches: number): Result<RegexScan, PatternTimeout>;
}

/** DI token for {@link RegexScanner}. */
export const REGEX_SCANNER = Symbol("RegexScanner");

/** Reduces a word to its stem, so inflections of one word compare equal. */
export interface Stemmer {
  /** The stem of one lowercased word; a word it has no rules for comes back unchanged. */
  stem(lowerWord: string): string;
}

/** DI token for {@link Stemmer}. */
export const STEMMER = Symbol("Stemmer");
