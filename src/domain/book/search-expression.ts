// A Calibre search expression read the way Calibre's own parser reads it (#172): a `template:`
// search can run code inside Calibre before 9.2.1, so the Content Server adapter refuses one
// before it sends anything; find_books finds ISBN terms in it (#237) and the words it reads as
// Fields (#464), and the server escapes a regex's \( and \) again for it (#465). Pure: strings in and out.

// Calibre replaces these escapes before it splits the text, so none of them ends a word or a quote.
// Two characters stand in for each, so a token's place is its place in the query.
const ESCAPE = /\\[\\"()]/g;
// Calibre's tokens: a parenthesis, a quoted word, or a plain word; a quote never closed is a token
// of its own. Its parser is Python, whose \s also matches U+001C-U+001F and U+0085, so those end a
// word here too.
// oxlint-disable-next-line no-control-regex -- U+001C-U+001F are separators to Calibre's parser
const TOKEN = /[()]|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+|"/g;
// As TOKEN, and as Calibre a word that starts with `@` runs on to its value: a user category's name
// may hold spaces (`@My Books:dune`).
// oxlint-disable-next-line no-control-regex -- as in TOKEN
const CATEGORY_TOKEN = /[()]|@.+?:[^")\s\u001C-\u001F\u0085]+|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+|"/g;
// Calibre cuts super-quoted text out before it splits, so nothing inside one ends a word or names a Field.
const SUPER_QUOTED = /""".*?"""/gs;

/** One token of a search expression: its text as written, escapes included, and where it starts. */
export interface ExpressionToken {
  text: string;
  start: number;
}

/** An unclosed quote: Calibre searches what follows it literally, as one value. */
export const UNCLOSED_QUOTE = '"';

/**
 * The tokens of `query` in order, as Calibre splits them; whitespace between them is not a token.
 * After an {@link UNCLOSED_QUOTE} the scan goes on, so a reader can be stricter than Calibre.
 */
export function expressionTokens(query: string): ExpressionToken[] {
  return tokensBy(query, TOKEN);
}

function tokensBy(query: string, pattern: RegExp): ExpressionToken[] {
  return [...query.replaceAll(ESCAPE, "__").matchAll(pattern)].map(({ 0: { length }, index: start }) => ({
    text: query.slice(start, start + length),
    start,
  }));
}

/** A word Calibre reads as the Field of a term when the Library has one by that name, and its term. */
export interface LocationTerm {
  /** The part before the term's first colon, as written. */
  word: string;
  /** The whole term as written. */
  term: string;
}

/**
 * The tokens Calibre reads for a Field, super-quoted text masked: none after an unclosed quote, where
 * Calibre reads no further, and that quote last, so a term before it is seen to have no value.
 */
function readTokens(query: string): ExpressionToken[] {
  // Same length, so a token's place in the masked query is its place in the query.
  const masked = query.replaceAll(SUPER_QUOTED, (quoted) => "_".repeat(quoted.length));
  const tokens = tokensBy(masked, CATEGORY_TOKEN);
  const unclosed = tokens.findIndex(({ text }) => text === UNCLOSED_QUOTE);
  return unclosed === -1 ? tokens : tokens.slice(0, unclosed + 1);
}

/** A token that starts a `word:` term, with where its colon is and the token after it. */
interface FieldToken extends ExpressionToken {
  colon: number;
  next: ExpressionToken | undefined;
}

function fieldTokens(query: string): FieldToken[] {
  const tokens = readTokens(query);
  return tokens.flatMap((token, i) => {
    const colon = token.text.indexOf(":");
    return token.text.startsWith('"') || colon < 1 ? [] : [{ ...token, colon, next: tokens[i + 1] }];
  });
}

/**
 * The `word:` terms of `query` that Calibre reads for a Field, in order: none inside quotes, and none
 * after an unclosed quote, where Calibre reads no further.
 */
export function locationTerms(query: string): LocationTerm[] {
  return fieldTokens(query).map(({ text, start, colon }) => {
    const term = query.slice(start, start + text.length);
    return { word: term.slice(0, colon), term };
  });
}

/** A term of an expression with the value Calibre reads for it. */
export interface ValueTerm {
  /** The Field's name as written, before the first colon. */
  word: string;
  /** The value: its quotes off, its escapes undone. */
  value: string;
  /** The whole term as written, a quoted value included. */
  term: string;
}

// A super-quoted part is read as it is; elsewhere a backslash escapes only these four.
const SUPER_QUOTED_OR_ESCAPE = /"""(.*?)"""|\\([\\"()])/gs;

const valueOf = (written: string): string =>
  written.replaceAll(SUPER_QUOTED_OR_ESCAPE, (_, whole?: string, escaped?: string) => whole ?? escaped ?? "");

/**
 * The `word:value` terms of `query` as {@link locationTerms} finds them, each with its value. Calibre
 * reads a quoted word after `word:` as the value, a space between them or not, and drops what stood
 * before the quote (`search:="Rust"` is `Rust`), as a probe of 9.21 showed (#498).
 */
export function valueTerms(query: string): ValueTerm[] {
  return fieldTokens(query).flatMap(({ text, start, colon, next }) => {
    const word = query.slice(start, start + colon);
    const end = start + text.length;
    // After a second colon (`tags:a:b "c"`) the quoted word is a term of its own.
    if (next?.text.startsWith('"') && !text.includes(":", colon + 1)) {
      if (next.text === UNCLOSED_QUOTE) return [];
      const close = next.start + next.text.length;
      return [{ word, value: valueOf(query.slice(next.start + 1, close - 1)), term: query.slice(start, close) }];
    }
    return [{ word, value: valueOf(query.slice(start + colon + 1, end)), term: query.slice(start, end) }];
  });
}

/** True when `query` holds a `template:` search anywhere, as Calibre would read it. */
export function isTemplateSearch(query: string): boolean {
  // Read past an unclosed quote, stricter than Calibre, so a hidden template is refused.
  return expressionTokens(query).some(({ text }) => {
    // A word's part before its first colon names its location; a quoted word keeps its opening
    // quote, so it never names one, as in Calibre, where it is always a value.
    const colon = text.indexOf(":");
    return colon !== -1 && text.slice(0, colon).toLowerCase() === "template";
  });
}

/**
 * True when `query` can be put in parentheses beside another term and mean what it means alone: every
 * parenthesis closed inside it and no quote left open (#240).
 */
export function isWholeExpression(query: string): boolean {
  let open = 0;
  for (const { text } of expressionTokens(query)) {
    if (text === UNCLOSED_QUOTE) return false;
    if (text === "(") open += 1;
    if (text === ")") open -= 1;
    // Closed before it was opened: it would close the parentheses put around it.
    if (open < 0) return false;
  }
  return open === 0;
}

/** The text inside each super-quoted value of `query` (`"""…"""`), which Calibre reads unchanged. */
export function superQuotedValues(query: string): string[] {
  return [...query.matchAll(SUPER_QUOTED)].map(([quoted]) => quoted.slice(3, -3));
}

/** Where the text of a `~` (regex) value starts and ends in the query, and whether it is in quotes. */
interface RegexValue {
  start: number;
  end: number;
  quoted: boolean;
}

/** The regex value a token holds: a quoted word that starts with `~`, or a word whose value does. */
function regexValueOf({ text, start }: ExpressionToken): RegexValue | undefined {
  const end = start + text.length;
  if (text.startsWith('"')) return text.startsWith('"~') ? { start: start + 2, end: end - 1, quoted: true } : undefined;
  // The value follows the first colon, or is the whole word; `tags:~"…"` leaves `~` alone, and Calibre drops it.
  const value = text.indexOf(":") + 1;
  return text[value] === "~" ? { start: start + value + 1, end, quoted: false } : undefined;
}

// Calibre's parser takes the backslash of each \( and \) before the regex sees it. In quotes one more
// gives the regex its escape back; outside them it takes two, since `\\(` there ends the word at `(`.
const BACKSLASHES_ADDED = { quoted: "\\", unquoted: String.raw`\\` } as const;

/** The value's text with each \( and \) escaped again, its escapes paired left to right as Calibre pairs them. */
function escapedAgain(query: string, masked: string, { start, end, quoted }: RegexValue): string {
  let text = "";
  let from = start;
  // A super-quoted part is masked, so it holds no escape.
  for (const { 0: escape, index } of masked.slice(start, end).matchAll(ESCAPE)) {
    // \\ and \" escape no parenthesis; they are matched only to pair the escapes as Calibre does.
    if (!"()".includes(escape.charAt(1))) continue;
    text += query.slice(from, start + index) + (quoted ? BACKSLASHES_ADDED.quoted : BACKSLASHES_ADDED.unquoted);
    from = start + index;
  }
  return text + query.slice(from, end);
}

/**
 * `query` with each `\(` and `\)` that Calibre's parser would unescape inside a `~` (regex) value
 * escaped again, so the regex engine gets the escape the agent wrote (#465, ADR-0042). A `\\(`, as
 * Calibre's manual writes it, already reaches the regex as `\(` and stays; so does every other
 * escape, every value that is no regex, every super-quoted value and anything after an unclosed quote.
 */
export function escapeRegexParens(query: string): string {
  // Same length, so a place in the masked query is its place in the query.
  const masked = query.replaceAll(SUPER_QUOTED, (quoted) => "_".repeat(quoted.length));
  const tokens = expressionTokens(masked);
  const unclosed = tokens.findIndex(({ text }) => text === UNCLOSED_QUOTE);
  let escaped = "";
  let from = 0;
  for (const token of unclosed === -1 ? tokens : tokens.slice(0, unclosed)) {
    const value = regexValueOf(token);
    if (value === undefined) continue;
    escaped += query.slice(from, value.start) + escapedAgain(query, masked, value);
    from = value.end;
  }
  return escaped + query.slice(from);
}
