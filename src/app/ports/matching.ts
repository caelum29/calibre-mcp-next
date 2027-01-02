// Ports of the matching adapters (src/adapters/matching/): a time-limited regex scanner and a
// stemmer, the text matching that needs something outside the pure domain.
import type { Result } from "../../domain/kernel/result.js";
import type { LanguageId } from "../../domain/language/language-pack.js";
import type { PassageMatches } from "../../domain/passages/passages.js";
import type { PatternTimeout, SafeRegex } from "../../domain/passages/safe-regex.js";

/** Up to `maxMatches` matches of a regex in a text, and whether there were more: findPassages' rule. */
export type RegexScan = PassageMatches;

/**
 * Runs a user's regex over a Book text under a time limit, so no pattern can stall the server
 * (calibre-mcp #637). Only patterns from compileSafeRegex reach it; `\b`, `\B`, `\w` and `\W` in them
 * count the letters and digits of every script (unicodeWordSource).
 */
export interface RegexScanner {
  scan(regex: SafeRegex, text: string, maxMatches: number): Result<RegexScan, PatternTimeout>;
  /**
   * The indexes of the `texts` the regex matches anywhere, in order, all of them under one time
   * limit: a Category's item names in one call, not one context per name (#451).
   */
  matchingIndexes(regex: SafeRegex, texts: readonly string[]): Result<number[], PatternTimeout>;
}

/** DI token for {@link RegexScanner}. */
export const REGEX_SCANNER = Symbol("RegexScanner");

/** Reduces a word to its stem, so inflections of one word compare equal. */
export interface Stemmer {
  /** The stem of one lowercased word; a word it has no rules for comes back unchanged. */
  stem(lowerWord: string): string;
  /** The stem of one lowercased word by the rules of one Language pack. */
  stemIn(lowerWord: string, language: LanguageId): string;
}

/** DI token for {@link Stemmer}. */
export const STEMMER = Symbol("Stemmer");
