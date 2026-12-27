// What \b, \B, \w and \W mean in a user's regex (#863): a word character is a letter, a combining
// mark or a digit of any script, or _. JavaScript's own escapes know only ASCII ones, with the u
// flag too, so the escapes are rewritten just before a scan. Pure.
import type { SafeRegex } from "./safe-regex.js";

const WORD_CHAR = /[\p{L}\p{M}\p{Nd}_]/u;

/** An escape, or a whole character class, whose `[(\w]` is no syntax of its own. */
const TOKEN = /\\[^]|\[(?:\\[^]|[^\]\\])*\]/g;

/**
 * The source to run over `texts` in place of the regex's own: its four word escapes rewritten,
 * everything else as the user wrote it.
 *
 * The u flag would bring `\p{L}`, but it also refuses patterns that compile without it (`a\-b`, a
 * lone `{`) and changes what `.` and the i flag match. A class of every word character of Unicode
 * makes a pattern slow to compile, and no time limit stops a compile. So the class lists the word
 * characters the texts hold.
 */
export function unicodeWordSource({ source }: SafeRegex, texts: readonly string[]): string {
  if (!/\\[bBwW]/.test(source)) return source;
  const word = wordClass(texts);
  const rewritten: Record<string, string> = {
    [String.raw`\w`]: word,
    [String.raw`\W`]: `(?:(?!${word})[^])`,
    [String.raw`\b`]: `(?:(?<=${word})(?!${word})|(?<!${word})(?=${word}))`,
    [String.raw`\B`]: `(?:(?<=${word})(?=${word})|(?<!${word})(?!${word}))`,
  };
  return source.replaceAll(TOKEN, (token) => rewritten[token] ?? token);
}

/** A class of the word characters in `texts`. */
function wordClass(texts: readonly string[]): string {
  const present = new Uint8Array(0x1_00_00);
  for (const text of texts) for (let i = 0; i < text.length; i++) present[text.charCodeAt(i)] = 1;
  // (?-i: keeps the class to what it lists: under the i flag a range would also match the other
  // case of what it spans.
  return `(?-i:[${rangesOf(present)}])`;
}

/**
 * The code units marked in `present` that are words, as class ranges. A range runs on over units
 * that are not present, so a Book of thousands of ideographs still gives a short class.
 */
function rangesOf(present: Uint8Array): string {
  let ranges = "";
  let range: { from: number; to: number } | undefined;
  const close = () => {
    if (range) ranges += `${escaped(range.from)}-${escaped(range.to)}`;
    range = undefined;
  };
  for (const [unit, isPresent] of present.entries()) {
    if (isPresent === 0) continue;
    if (isWord(unit)) range = { from: range?.from ?? unit, to: unit };
    else close();
  }
  close();
  return ranges;
}

const isWord = (unit: number) => WORD_CHAR.test(String.fromCharCode(unit));

const escaped = (unit: number) => String.raw`\u${unit.toString(16).padStart(4, "0")}`;
