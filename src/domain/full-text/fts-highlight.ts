// Repairs Calibre full-text search snippets whose highlight markers Calibre put on the wrong
// words (calibre-mcp #308), ported from the Old server's src/calibre/fts-highlight.ts. Good
// snippets pass through byte-identical. Pure: the stemmer comes in as a function (ADR-0017).

/** Highlight marker pair the snippets were requested with. */
export interface HighlightMarkers {
  start: string;
  end: string;
}

/** Stems one lowercased word; inflections of a word must share its stem. */
export type Stem = (lowerWord: string) => string;

/** How to repair: the markers Calibre used and the stemmer that matches inflections. */
export interface SnippetRepair extends HighlightMarkers {
  stem: Stem;
}

/** One query match unit: a quoted phrase (several words in order) or a single bare word. */
interface QueryUnit {
  words: string[];
  prefix: boolean;
}

/** Everything one repair call needs, passed down as one value. */
interface Repair {
  units: QueryUnit[];
  span: RegExp;
  markers: HighlightMarkers;
  stem: Stem;
}

// FTS5 operators are case-sensitive keywords; lowercase "and" is an ordinary term.
const OPERATORS = new Set(["AND", "OR", "NOT", "NEAR"]);
const WORD = /[\p{L}\p{N}]+/gu;

/**
 * Repair snippets whose highlights don't belong to `query`. A snippet without a highlight, or
 * whose every highlight matches a query term, is returned unchanged.
 *
 * Why: Calibre's /fts/snippets sometimes shifts the markers right of the real match (suspected
 * byte-vs-char offsets after non-ASCII text). Until that is fixed upstream, highlights unrelated
 * to the query are stripped and the query re-highlighted around the valid ones.
 */
export function repairSnippets(query: string, snippets: string[], how: SnippetRepair): string[] {
  const units = parseQuery(query);
  if (units.length === 0) return snippets;
  const markers = { start: how.start, end: how.end };
  // Only a tight span (`>>word<<`, no space just inside either marker, one line) is a Calibre
  // highlight; loose `>>`/`<<` are book text such as C++ stream operators and stay untouched.
  const bad = `[${escapeRe(markers.start + markers.end)}\\s]`;
  const ok = `[^${escapeRe(markers.start + markers.end)}\\n]`;
  const inner = `(?!${bad})(${ok}*?)(?<!${bad})`;
  const span = new RegExp(`${escapeRe(markers.start)}${inner}${escapeRe(markers.end)}`, "gu");
  const repair: Repair = { units, span, markers, stem: how.stem };
  return snippets.map((s) => repairOne(s, repair));
}

/** Keep valid highlights, unmark bad ones, re-highlight the query in the unmarked stretches. */
function repairOne(snippet: string, repair: Repair): string {
  // Each non-empty highlight with its inner text (group 1).
  const spans = [...snippet.matchAll(repair.span)].flatMap((m) => (m[1] ? [{ m, inner: m[1] }] : []));
  // No highlight → never inject one; all valid → Calibre got it right.
  if (spans.every(({ inner }) => spanIsValid(inner, repair))) return snippet;
  let out = "";
  let plain = "";
  // Where an unmarked span's edges sit in `plain`: Calibre's markers stood at a word boundary,
  // so `>>foo<<>>bogus<<foo` must not re-match as one word `bogusfoo`.
  let cuts: number[] = [];
  let cursor = 0;
  for (const { m, inner } of spans) {
    plain += snippet.slice(cursor, m.index);
    cursor = m.index + m[0].length;
    if (spanIsValid(inner, repair)) {
      out += highlight(plain, repair, cuts) + m[0];
      plain = "";
      cuts = [];
    } else {
      cuts.push(plain.length);
      plain += inner;
      cuts.push(plain.length);
    }
  }
  return out + highlight(plain + snippet.slice(cursor), repair, cuts);
}

// A span is a real highlight when each of its words matches some query term.
function spanIsValid(inner: string, { units, stem }: Repair): boolean {
  const words = inner.match(WORD) ?? [];
  return words.every((w) =>
    units.some((u) => u.words.some((t) => wordMatches(w, { text: t, prefix: u.prefix }, stem))),
  );
}

/** Wrap every occurrence of a query unit (phrase words in order) in the markers. */
function highlight(text: string, { units, markers, stem }: Repair, cuts: number[]): string {
  const words = splitAt([...text.matchAll(WORD)], cuts);
  // Longest phrases first, so "event sourcing" wins over a bare "event".
  const ordered = [...units].sort((a, b) => b.words.length - a.words.length);
  let out = "";
  let cursor = 0;
  let i = 0;
  while (i < words.length) {
    const unit = ordered.find((u) =>
      u.words.every((t, k) => {
        const word = words[i + k];
        return word !== undefined && wordMatches(word.text, { text: t, prefix: u.prefix }, stem);
      }),
    );
    const first = words[i];
    const last = unit && words[i + unit.words.length - 1];
    if (!unit || !first || !last) {
      i++;
      continue;
    }
    const from = first.index;
    const to = last.index + last.text.length;
    out += `${text.slice(cursor, from)}${markers.start}${text.slice(from, to)}${markers.end}`;
    cursor = to;
    i += unit.words.length;
  }
  return out + text.slice(cursor);
}

/** A word of the text and its offset. */
interface Word {
  text: string;
  index: number;
}

// Split words that straddle a cut (an unmarked span's edge) into separate words.
function splitAt(matches: RegExpExecArray[], cuts: number[]): Word[] {
  const out: Word[] = [];
  for (const m of matches) {
    const start = m.index;
    let from = start;
    const to = from + m[0].length;
    for (const c of cuts) {
      if (c <= from || c >= to) continue;
      out.push({ text: m[0].slice(from - start, c - start), index: from });
      from = c;
    }
    out.push({ text: m[0].slice(from - start), index: from });
  }
  return out;
}

/**
 * Query → match units: quoted phrases and bare words; operators and NEAR distances dropped, and
 * NOT's operand (word, prefix, phrase or group) skipped — those words must NOT be in the match.
 */
function parseQuery(query: string): QueryUnit[] {
  const tokens = query.replaceAll(/,\s*\d+\s*\)/g, ")").match(QUERY_TOKEN) ?? [];
  const units: QueryUnit[] = [];
  // Tokens up to this index belong to a NOT operand and are skipped.
  let skipThrough = -1;
  for (const [i, token] of tokens.entries()) {
    if (i <= skipThrough) continue;
    if (token === "NOT") {
      skipThrough = operandEnd(tokens, i + 1);
      continue;
    }
    if (token === "(" || token === ")" || OPERATORS.has(token)) continue;
    if (token.startsWith('"')) {
      const words = token.match(WORD) ?? [];
      if (words.length) units.push({ words, prefix: false });
      continue;
    }
    const prefix = token.endsWith("*");
    for (const w of token.match(WORD) ?? []) units.push({ words: [w], prefix });
  }
  return units;
}

// Phrases, parens, and runs of anything else; a lone unclosed quote matches nothing (dropped).
const QUERY_TOKEN = /"[^"]*"|[()]|[^\s()"]+/g;

/**
 * Index of the last token of the operand starting at `i`: one token, a (group) or NEAR(...).
 * Column filters are not handled: Calibre's FTS table has none, so it rejects them (#419).
 */
function operandEnd(tokens: string[], i: number): number {
  const near = tokens[i] === "NEAR";
  let j = near && tokens[i + 1] === "(" ? i + 1 : i;
  if (tokens[j] !== "(") return i;
  for (let depth = 0; j < tokens.length; j++) {
    if (tokens[j] === "(") depth++;
    else if (tokens[j] === ")" && --depth === 0) break;
  }
  return j;
}

/** A query word and whether it ended in `*`. */
interface Term {
  text: string;
  prefix: boolean;
}

// Case-, diacritic- and stem-tolerant, and lenient on purpose: Calibre matches stemmed, and a
// false "valid" only keeps Calibre's own output, while a false "invalid" would strip a correct
// highlight.
function wordMatches(word: string, term: Term, stem: Stem): boolean {
  const w = fold(word);
  const t = fold(term.text);
  if (w === t) return true;
  if (term.prefix) return w.startsWith(t);
  // SQLite's porter tokenizer leaves text tokens under 3 chars unstemmed, and a shifted marker
  // often lands on a short common word: `us`/`on` must not pass for use/only/one. A short
  // QUERY term still matches its inflections (go → going), as porter stems those to it.
  if (w.length < 3) return false;
  if (stem(w) === stem(t)) return true;
  const shorter = Math.min(w.length, t.length);
  const cp = commonPrefix(w, t);
  // Short words: only a short inflection ("api"→"apis"), not "the"→"theory".
  if (shorter < 4) return cp === shorter && Math.abs(w.length - t.length) <= 2;
  return cp >= Math.max(4, shorter - 3);
}

// Lowercase first: foldAccents folds only lowercase ё, so Ё must be lowered before it.
function fold(s: string): string {
  return foldAccents(s.toLowerCase());
}

/** Strip Latin and Greek diacritics (é → e) and fold ё → е; Cyrillic й and ї keep their marks. */
function foldAccents(s: string): string {
  return s
    .normalize("NFKD")
    .replaceAll(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
    .normalize("NFC")
    .replaceAll("ё", "е");
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function escapeRe(s: string): string {
  return s.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}
