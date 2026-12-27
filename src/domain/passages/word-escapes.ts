// What \b, \B, \w and \W mean in a user's regex (#863): a word character is a letter, a combining
// mark or a digit of any script, or _. JavaScript's own escapes know only ASCII ones, with the u
// flag too, so the escapes are rewritten just before a scan. Pure.
import type { SafeRegex } from "./safe-regex.js";

const WORD_CLASS = String.raw`[\p{L}\p{M}\p{Nd}_]`;
const WORD_CHAR = new RegExp(WORD_CLASS, "u");

const ESCAPE = /\\[^]/g;

/** An escape, or a whole character class. */
const TOKEN = /\\[^]|\[(?:\\[^]|[^\]\\])*\]/g;

/**
 * The source to run over `texts` in place of the regex's own: its four word escapes rewritten,
 * everything else as the user wrote it.
 *
 * The u flag would bring `\p{L}`, but it also refuses patterns that compile without it (`a\-b`, a
 * lone `{`) and changes what `.` and the i flag match, so only a user's own `(?u)` sets it. Without
 * it, a class of every word character of Unicode makes some patterns compile for over a minute,
 * and no time limit stops a compile: the class lists only what the texts hold.
 */
export function unicodeWordSource({ source, flags }: SafeRegex, texts: readonly string[]): string {
  if (!/\\[bBwW]/.test(source)) return source;
  const word = flags.includes("u") ? WORD_CLASS : wordUnit(texts);
  const rewritten: Record<string, string> = {
    [String.raw`\w`]: word,
    [String.raw`\W`]: nonWord(word),
    [String.raw`\b`]: `(?:(?<=${word})(?!${word})|(?<!${word})(?=${word}))`,
    [String.raw`\B`]: `(?:(?<=${word})(?=${word})|(?<!${word})(?!${word}))`,
  };
  return source.replaceAll(TOKEN, (token) =>
    token.startsWith("[") ? rewrittenClass(token, word) : (rewritten[token] ?? token),
  );
}

const nonWord = (word: string) => `(?:(?!${word})[^])`;

/**
 * A character class with `\w` or `\W` in it. The class stays, ranges and all, for the characters
 * its word escape does not decide. The two ways to match share no character: a repeated group
 * whose alternatives overlap backtracks exponentially.
 */
function rewrittenClass(charClass: string, word: string): string {
  const escapes = new Set(charClass.match(ESCAPE));
  const holdsWord = escapes.has(String.raw`\w`);
  const holdsNonWord = escapes.has(String.raw`\W`);
  if (!holdsWord && !holdsNonWord) return charClass;
  const negated = charClass.startsWith("[^");
  if (holdsWord) return negated ? `(?:(?!${word})${charClass})` : `(?:${word}|(?!${word})${charClass})`;
  // JavaScript's \W holds every letter that is not ASCII. \s holds no word character, and reads the
  // same to its neighbours: a hyphen next to it is a literal one.
  const rest = charClass.replaceAll(ESCAPE, (escape) => (escape === String.raw`\W` ? String.raw`\s` : escape));
  return negated ? `(?:(?=${word})${rest})` : `(?:${nonWord(word)}|(?=${word})${rest})`;
}

/**
 * One code unit of a word character in `texts`, for a regex without the u flag, which reads a
 * character past U+FFFF as two units: each half counts only beside its other half.
 */
function wordUnit(texts: readonly string[]): string {
  const seen = new Set<string>();
  for (const text of texts) for (const char of text) seen.add(char);
  const chars = [...seen].sort();
  // no range may span the surrogates: the halves of an emoji would count as word characters
  const below = wordRanges(chars.filter((char) => char < "\ud800"));
  const above = wordRanges(chars.filter((char) => char > "\udfff"));
  const single = `[${below}${above}]`;
  const pairs = wordPairs(chars.filter((char) => char.length === 2));
  if (pairs === "") return single;
  return String.raw`(?:${single}|(?=${pairs})[\ud800-\udbff]|[\udc00-\udfff](?<=${pairs}))`;
}

/**
 * The last code units of the word characters among `chars`, which are sorted, as class ranges. A
 * range runs on until a non-word character of the texts, so a Book of thousands of ideographs still
 * gives a short class.
 */
function wordRanges(chars: readonly string[]): string {
  const ranges: { from: string; to: string }[] = [];
  let open: { from: string; to: string } | undefined;
  for (const char of chars) {
    if (!WORD_CHAR.test(char)) {
      open = undefined;
    } else if (open) {
      open.to = char;
    } else {
      open = { from: char, to: char };
      ranges.push(open);
    }
  }
  return ranges.map(({ from, to }) => `${escapedLastUnit(from)}-${escapedLastUnit(to)}`).join("");
}

/** The two-unit word characters among `chars` as alternatives, one per set of second units. */
function wordPairs(chars: readonly string[]): string {
  const byFirst = new Map<string, string[]>();
  for (const char of chars) {
    const group = byFirst.get(char.charAt(0));
    if (group) group.push(char);
    else byFirst.set(char.charAt(0), [char]);
  }
  const firstsOf = new Map<string, string>();
  for (const [first, group] of byFirst) {
    // most first units lead only to letters: one alternative for all of them keeps the source short
    const seconds = group.every((char) => WORD_CHAR.test(char)) ? String.raw`\udc00-\udfff` : wordRanges(group);
    if (seconds !== "") firstsOf.set(seconds, (firstsOf.get(seconds) ?? "") + escapedLastUnit(first));
  }
  return [...firstsOf].map(([seconds, firsts]) => `[${firsts}][${seconds}]`).join("|");
}

const escapedLastUnit = (char: string) =>
  String.raw`\u${char
    .charCodeAt(char.length - 1)
    .toString(16)
    .padStart(4, "0")}`;
