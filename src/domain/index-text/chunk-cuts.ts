// Cuts a text into consecutive windows that fit the embedder (GLOSSARY: Chunk). Ported from the Old server's
// src/semantic/chunk.ts.

/** One window with its span in the text it was cut from. */
export interface EmbedChunk {
  body: string;
  charStart: number;
  charEnd: number;
}

/** What a window may hold and where it may end. */
export interface ChunkForEmbeddingOptions {
  /** Target size of a window, in units of `lengthFn` (by default characters). */
  budget?: number;
  /** What consecutive windows share, in CHARACTERS: the next one starts that far back. */
  overlap?: number;
  /**
   * The size of a text. It must not shrink as a slice grows, which holds for characters and for real tokenizers:
   * the search for the budget's edge (`budgetEnd`) relies on it.
   */
  lengthFn?: (s: string) => number;
  /** BCP 47 locale of the text, for sentence ends; {@link DEFAULT_SENTENCE_LOCALE} when it is not known. */
  locale?: string;
}

/** The locale of a text whose language is not known. */
const DEFAULT_SENTENCE_LOCALE = "en";

const DEFAULT_BUDGET = 900;
// Two ablations (arXiv 2601.14123; the late-chunking paper) found that overlap finds nothing more, and it made 13%
// more windows at 120 of 900 characters.
const DEFAULT_OVERLAP = 0;

// Where a window ends by preference, strongest first; sentence ends and spaces come after them, in findBreak.
const SEPARATORS = ["\n## ", "\n### ", "\n\n", "\n"];

/** Where the window that starts at `start` may end: in `[floor, hardEnd]`. */
interface BreakWindow {
  start: number;
  floor: number;
  hardEnd: number;
}

/** Characters after the window that the segmenter sees, so that a boundary at the window's edge is a real one. */
const SENTENCE_LOOKAHEAD = 64;

const segmenters = new Map<string, Intl.Segmenter>();

/** One sentence segmenter per locale, kept because making one is the expensive part. */
function sentenceSegmenter(locale: string): Intl.Segmenter {
  const known = segmenters.get(locale);
  if (known) return known;
  const made = new Intl.Segmenter(locale, { granularity: "sentence" });
  segmenters.set(locale, made);
  return made;
}

/**
 * The last sentence end in `[floor, hardEnd]`, or -1. UAX #29 has no sentence end after "e.g." or "Fig." before a
 * lower-case word or a number, and has one after "?" and "!". A sentence keeps its trailing spaces.
 */
function sentenceBreak(text: string, { start, floor, hardEnd }: BreakWindow, locale: string): number {
  const windowEnd = Math.min(text.length, hardEnd + SENTENCE_LOOKAHEAD);
  let best = -1;
  for (const { index, segment } of sentenceSegmenter(locale).segment(text.slice(start, windowEnd))) {
    const end = start + index + segment.length;
    if (end > hardEnd) break;
    // the slice's own end is not a sentence end unless the text really ends there
    if (end >= floor && (end < windowEnd || windowEnd === text.length)) best = end;
  }
  return best;
}

/** True for a UTF-16 high surrogate (first half of an astral code point). */
function isHighSurrogate(code: number): boolean {
  return code >= 0xd8_00 && code <= 0xdb_ff;
}

/**
 * Where the window ends: after the last of the strongest separator it holds past `floor`, else after the last
 * sentence, else after the last space, else at `hardEnd`. Never inside a surrogate pair.
 */
function findBreak(text: string, window: BreakWindow, locale: string): number {
  const { floor, hardEnd } = window;
  for (const separator of SEPARATORS) {
    const at = text.lastIndexOf(separator, hardEnd - 1);
    const end = at + separator.length; // the separator stays with the window it ends
    if (at >= floor && end <= hardEnd) return end;
  }
  const sentence = sentenceBreak(text, window, locale);
  if (sentence > 0) return sentence;
  const space = text.lastIndexOf(" ", hardEnd - 1);
  if (space >= floor && space + 1 <= hardEnd) return space + 1;
  return isHighSurrogate(text.charCodeAt(hardEnd - 1)) ? hardEnd - 1 : hardEnd;
}

/** After this many guesses by density the search halves its bracket, which bounds the worst case. */
const INTERPOLATION_PROBES = 4;

/** A window this full is taken: the exact edge is not worth more calls. */
const ACCEPT_FRACTION = 0.95;

/** The search for the end of one window. */
interface BudgetProbe {
  text: string;
  start: number;
  /** The last end that is tried. */
  ceil: number;
  budget: number;
  len: (s: string) => number;
  /** Characters per unit of `len`, as the window before measured it. */
  hint: number;
}

/**
 * An end in `(start, ceil]` whose slice fills the budget to 95% or cannot be longer. A real tokenizer takes about a
 * millisecond per call, so the first guess comes from the density of the window before and mostly holds: 1 to 2
 * calls per window, where a plain binary search made 13. At least `start + 1`, also when one character is over
 * the budget, so that the cutting moves on.
 */
function budgetEnd({ text, start, ceil, budget, len, hint }: BudgetProbe): { end: number; charsPerUnit: number } {
  let lo = start; // the largest end known to fit
  let loUnits = 0;
  let hi = ceil + 1; // the smallest end known to be over, or one past the ceiling
  let guess = Math.min(Math.max(start + Math.round(budget * hint), start + 1), ceil);

  for (let probes = 1; lo + 1 < hi; probes++) {
    const units = len(text.slice(start, guess));
    if (units <= budget) {
      lo = guess;
      loUnits = units;
      if (units >= budget * ACCEPT_FRACTION) break;
    } else {
      hi = guess;
    }
    if (lo + 1 >= hi) break;
    const density = units > 0 ? (guess - start) / units : hint;
    const next = probes < INTERPOLATION_PROBES ? start + Math.round(budget * density) : lo + ((hi - lo) >> 1);
    // strictly inside the bracket, so that it shrinks with every call
    guess = Math.min(Math.max(next, lo + 1), hi - 1);
  }

  return { end: Math.max(lo, start + 1), charsPerUnit: loUnits > 0 ? (lo - start) / loUnits : hint };
}

/** `text` as consecutive windows, in order; one of white space alone is left out. */
export function chunkForEmbedding(text: string, options: ChunkForEmbeddingOptions = {}): EmbedChunk[] {
  return [...chunkSteps(text, options)];
}

/** How long the cutting may hold the event loop, in milliseconds. */
const YIELD_EVERY_MS = 20;

/**
 * The windows of {@link chunkForEmbedding}, cut with pauses for the event loop. With a real tokenizer a big Book
 * takes 20 to 40 s, and without pauses the time limits of requests that were already answered ran out meanwhile.
 */
export async function chunkForEmbeddingAsync(
  text: string,
  options: ChunkForEmbeddingOptions = {},
): Promise<EmbedChunk[]> {
  const chunks: EmbedChunk[] = [];
  let since = Date.now();
  for (const chunk of chunkSteps(text, options)) {
    chunks.push(chunk);
    if (Date.now() - since >= YIELD_EVERY_MS) {
      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      since = Date.now();
    }
  }
  return chunks;
}

/** The cutting, one window per step. */
function* chunkSteps(text: string, options: ChunkForEmbeddingOptions): Generator<EmbedChunk> {
  const budget = Math.max(1, Math.trunc(options.budget ?? DEFAULT_BUDGET));
  const overlap = Math.max(0, Math.min(Math.trunc(options.overlap ?? DEFAULT_OVERLAP), budget - 1));
  const len = options.lengthFn ?? ((s: string) => s.length);
  const locale = options.locale ?? DEFAULT_SENTENCE_LOCALE;
  const total = text.length;

  let start = 0;
  let charsPerUnit = 1;
  while (start < total) {
    // 8 characters per unit: English prose has 4 to 6 per token, so the budget's edge lies before the ceiling
    const ceil = Math.min(total, start + budget * 8);
    const probed = budgetEnd({ text, start, ceil, budget, len, hint: charsPerUnit });
    const hardEnd = probed.end;
    charsPerUnit = probed.charsPerUnit;

    // at least half full, so that an early separator does not leave next to nothing
    const floor = start + Math.floor((hardEnd - start) * 0.5);
    const end = hardEnd >= total ? total : findBreak(text, { start, floor, hardEnd }, locale);

    const body = text.slice(start, end);
    if (body.trim().length > 0) yield { body, charStart: start, charEnd: end };

    if (end >= total) break;
    start = end - overlap > start ? end - overlap : end;
  }
}
