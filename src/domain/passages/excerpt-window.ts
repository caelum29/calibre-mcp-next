// Which part of a Chunk a search shows: the one that holds the question's words, not the Chunk's head
// (calibre-mcp #243). Ported from the Old server's src/semantic/snippet.ts. Ranking never reads it.
import type { LanguageStemmer } from "../language/language-pack.js";
import { STOPWORDS } from "../language/packs.js";
import { stemmedTokens } from "../language/stem-text.js";

/** Where an excerpt starts in the text it is cut from, and its words, after a "…" when it starts past 0. */
export interface ExcerptWindow {
  start: number;
  text: string;
}

/** What a window is chosen by. */
export interface ExcerptOptions {
  /** In UTF-16 code units. */
  width: number;
  stemmer: LanguageStemmer;
}

// Wide enough that an agent can often use a Passage without opening the Book (calibre-mcp #708).
const EXCERPT_CHARS = 800;
// Stems shorter than this are noise even when they are no stop words.
const MIN_TERM_CHARS = 3;
// How far back from a word to look for the start of its sentence, and how far the head of a text may move
// forward to one (calibre-mcp #657). A guess, not measured: moving further hides more.
const MAX_SENTENCE_LEAD = 160;
// Near the end a window may start late, at a sentence, only while it keeps this share of the width. A guess, not
// measured.
const MIN_TAIL_SHARE = 2 / 3;
const SENTENCE_END = /[.!?…]\s+|\n/g;
// A word may open a window only if it weighs at least this share of the rarest one. A guess, not measured.
const ANCHOR_WEIGHT_SHARE = 0.5;

/** A word of the question where the text has it. */
interface Hit {
  stem: string;
  index: number;
  length: number;
}

/**
 * The window of `width` characters whose words of `question` weigh most, each word counted once and by its rarity
 * in `text`, so that a rare word outweighs one that is everywhere; on a tie the earliest. It opens at the start of
 * a sentence. Without any of the words it is the head of the text, and a text that fits is given whole.
 */
export function excerptWindow(text: string, question: string, { width, stemmer }: ExcerptOptions): ExcerptWindow {
  if (text.length <= width) return { start: 0, text };
  const terms = topicStems(question, stemmer);
  const hits = terms.size === 0 ? [] : [...stemmedTokens(text, stemmer)].filter(({ stem }) => terms.has(stem));
  return cut(text, hits.length === 0 ? headStart(text, width) : bestStart(text, hits, width), width);
}

/** The start of the window whose distinct words weigh most. */
function bestStart(text: string, hits: readonly Hit[], width: number): number {
  const occurrences = new Map<string, number>();
  for (const { stem } of hits) occurrences.set(stem, (occurrences.get(stem) ?? 0) + 1);
  const weight = (stem: string): number => 1 / (occurrences.get(stem) ?? 1);
  // A word that is everywhere must not decide where the window starts, even when the window also reaches a rare one.
  const rarest = Math.max(...[...occurrences.keys()].map(weight));
  const anchors = hits.filter(({ stem }) => weight(stem) >= rarest * ANCHOR_WEIGHT_SHARE);

  let best = { start: 0, score: 0 };
  for (const anchor of anchors) {
    const start = placeWindow(text, anchor.index, width);
    const inside = hits.filter(({ index, length }) => index >= start && index + length <= start + width);
    const score = [...new Set(inside.map(({ stem }) => stem))].reduce((sum, stem) => sum + weight(stem), 0);
    if (score > best.score) best = { start, score };
  }
  return best.start;
}

/** The window at `at`, moved off a split surrogate pair. */
function cut(text: string, at: number, width: number): ExcerptWindow {
  const start = pairStart(text, at);
  const shown = wholeSlice(text, start, start + width);
  return { start, text: start > 0 ? `…${shown}` : shown };
}

/**
 * Where the head of a text starts: at 0, unless the text opens inside a sentence (its first letter is a small one,
 * as when a Chunk ends at a hard line break) and a sentence starts soon after with enough text behind it.
 */
function headStart(text: string, width: number): number {
  const first = text.search(/\S/);
  if (first === -1 || !/^\p{Ll}/u.test(text.slice(first))) return 0;
  const end = text.slice(first).matchAll(SENTENCE_END).next().value;
  if (end === undefined) return 0;
  const start = first + end.index + end[0].length;
  return start <= MAX_SENTENCE_LEAD && text.length - start >= width * MIN_TAIL_SHARE ? start : 0;
}

// A cut between the halves of a surrogate pair leaves text that is not well-formed, which some clients reject.
const isHigh = (code: number): boolean => code >= 0xd8_00 && code <= 0xdb_ff;
const isLow = (code: number): boolean => code >= 0xdc_00 && code <= 0xdf_ff;
const splitsPair = (text: string, at: number): boolean =>
  at > 0 && isLow(text.charCodeAt(at)) && isHigh(text.charCodeAt(at - 1));

/** `at`, past the second half of a pair it would split. */
const pairStart = (text: string, at: number): number => (splitsPair(text, at) ? at + 1 : at);

/** `[start, end)` of the text, one unit shorter where it would end inside a pair. */
const wholeSlice = (text: string, start: number, end: number): string =>
  text.slice(start, splitsPair(text, end) ? end - 1 : end);

/** The distinct stems of the question's words, without stop words and very short stems. */
function topicStems(question: string, stemmer: LanguageStemmer): Set<string> {
  const stems = new Set<string>();
  for (const { stem, index, length } of stemmedTokens(question, stemmer)) {
    const word = question
      .slice(index, index + length)
      .toLowerCase()
      .replaceAll("ё", "е");
    if (!STOPWORDS.has(word) && stem.length >= MIN_TERM_CHARS) stems.add(stem);
  }
  return stems;
}

/**
 * Where the window for a word at `at` starts: at its sentence. Near the end it moves back, so that it keeps most of
 * its width: to the earliest sentence that leaves enough, else to a word that leaves the whole width.
 */
function placeWindow(text: string, at: number, width: number): number {
  const start = sentenceStart(text, at);
  if (text.length - start >= width) return start;
  const back = text.length - width;
  const sentence = firstSentenceStart(text, back, start);
  if (sentence !== undefined && text.length - sentence >= width * MIN_TAIL_SHARE) return sentence;
  return wordStartFrom(text, back, start);
}

/** The start of the sentence that holds `at`, when it is near enough; else `at`. */
function sentenceStart(text: string, at: number): number {
  const from = Math.max(0, at - MAX_SENTENCE_LEAD);
  let start = from === 0 ? 0 : at;
  for (const end of text.slice(from, at).matchAll(SENTENCE_END)) start = from + end.index + end[0].length;
  return start;
}

/** The earliest start of a sentence in `[from, to]`, undefined when there is none. */
function firstSentenceStart(text: string, from: number, to: number): number | undefined {
  if (from === 0 || /[.!?…]\s$|\n$/.test(text.slice(Math.max(0, from - 2), from))) return from;
  const end = text.slice(from, to).matchAll(SENTENCE_END).next().value;
  return end && from + end.index + end[0].length;
}

/** `from`, or the start of the next word up to `limit` when it lies inside a word. */
function wordStartFrom(text: string, from: number, limit: number): number {
  if (from === 0 || /\s/.test(text.charAt(from - 1))) return from;
  const space = text.slice(from, limit).search(/\s/);
  return space === -1 ? from : from + space + 1;
}

/** A Chunk as an excerpt is cut from it. */
interface ShownChunk {
  /** Where it starts in the clean Book text. */
  charStart: number;
  /** Its words there, without Figure markers. */
  cleanText: string;
}

/** The excerpt of a Chunk that answers `question`, and where it starts in the clean Book text. */
export function passageExcerpt(
  { charStart, cleanText }: ShownChunk,
  { question, inOneBook, stemmer }: { question: string; inOneBook: boolean; stemmer: LanguageStemmer },
): { offset: number; excerpt: string } {
  // inside one Book the whole Chunk is shown: the agent has chosen the Book and reads on in it
  const width = inOneBook ? cleanText.length : EXCERPT_CHARS;
  const { start, text } = excerptWindow(cleanText, question, { width, stemmer });
  return { offset: charStart + start, excerpt: text };
}
