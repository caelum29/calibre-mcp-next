// A Calibre search expression read the way Calibre's own parser reads it (#172): a `template:`
// search can run code inside Calibre before 9.2.1, so the Content Server adapter refuses one
// before it sends anything. Pure: a string in, a yes or no out.

// Calibre replaces these escapes before it splits the text, so none of them ends a word or a quote.
const ESCAPE = /\\[\\"()]/g;
// Calibre's tokens: a parenthesis, a quoted word, or a plain word. Its parser is Python, whose \s
// also matches U+001C-U+001F and U+0085, so those end a word here too. An unclosed quote starts
// no word and the scan goes on past it: stricter than Calibre, so a hidden template is refused.
// oxlint-disable-next-line no-control-regex -- U+001C-U+001F are separators to Calibre's parser
const TOKEN = /[()]|"[^"]*"|[^"()\s\u001C-\u001F\u0085]+/g;

/** True when `query` holds a `template:` search anywhere, as Calibre would read it. */
export function isTemplateSearch(query: string): boolean {
  for (const [token] of query.replaceAll(ESCAPE, "_").matchAll(TOKEN)) {
    // A word's part before its first colon names its location; a quoted word keeps its opening
    // quote, so it never names one, as in Calibre, where it is always a value.
    const colon = token.indexOf(":");
    if (colon !== -1 && token.slice(0, colon).toLowerCase() === "template") return true;
  }
  return false;
}
