// The language check behind the report-language hook (#263): a report to Artem is written in
// Ukrainian, with English terms and identifiers left as they are.

// Fewer plain words than this is an ack, not a report: there is nothing to explain in it.
const MIN_PLAIN_WORDS = 6;
/** The share of plain words with a Cyrillic letter a report needs. */
export const MIN_UKRAINIAN_SHARE = 0.5;

// A fence opens at a line start (maybe indented, as in a list) and runs to its closing line or to the end.
const FENCED_CODE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gm;
// A span ends at its paragraph, as in Markdown: a stray backtick must not hide the prose after it.
const CODE_SPAN = /(`+)(?:(?!\n[ \t]*\n)[\s\S])*?\1/g;
// Markdown around a word (`**`, `(`, `,`) is not part of it; the characters that mark code are kept.
const EDGES = /^[^\p{L}\p{N}_#@\\/.]+|[^\p{L}\p{N}_\\/]+$/gu;
// A URL never needs its own rule: its `/` and `.` already make it code-like.
const CODE_LIKE = /[_./\\#@\d]|\p{Ll}\p{Lu}|\p{Lu}{2}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;

/** A word of prose: it has a letter, and nothing that marks an identifier, path, number or acronym. */
function isPlainWord(token) {
  return /\p{L}/u.test(token) && !CODE_LIKE.test(token);
}

/** The plain words of `text`, outside fenced code and code spans. */
function plainWords(text) {
  return text
    .replaceAll(FENCED_CODE, " ")
    .replaceAll(CODE_SPAN, " ")
    .split(/\s+/)
    .map((token) => token.replaceAll(EDGES, ""))
    .filter((token) => isPlainWord(token));
}

/** Whether a report to Artem is written in Ukrainian, judged by its plain words outside code. */
export function reportLanguage(text) {
  const words = plainWords(text);
  if (words.length < MIN_PLAIN_WORDS) return { ok: true };
  const share = words.filter((word) => CYRILLIC.test(word)).length / words.length;
  return share < MIN_UKRAINIAN_SHARE ? { ok: false, share } : { ok: true };
}
