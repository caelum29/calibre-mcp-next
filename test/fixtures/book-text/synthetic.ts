// Lines written by hand for the golden test of the normalisation: each rule of every rule set has one
// here that it changes, each kind of code has one it must leave alone, and a line that looks like a
// fence but is none must not stop them. Escapes keep the invisible characters visible.

/** One line or block per rule, appended to every golden sample. */
export const SYNTHETIC = [
  // controls-and-spaces: a control, a zero-width space, a no-break space, CRLF, a line separator
  "bell\u0007 zero\u200Bwidth no\u00A0break\r\nline\u2028separator\fnext page",
  // nfkc folds the ligature and the full-width letter, and keeps the superscript and the numero sign
  "ﬁnal Ａ x² № 7",
  // hyphen-join: a line-end hyphen, and a soft hyphen inside a word
  "inter-\nnational soft\u00ADhyphen Кни-\nга",
  // a line of tildes is the book's own text: the rules below still run after it
  "~~~",
  // markdown-strong, markdown-em; a product and an escaped star stay as text
  String.raw`**bold words** and *emphasised words*, 2 * 3 and \*starred\*`,
  // markdown-code-span: plain, and padded around a backtick
  "a `span` and `` ` `` and word`inside`word",
  // markdown-literals: escapes, the three entities, the empty comment, a hash that opens a line
  String.raw`\[note\] &lt;tag&gt; &amp; a &#61; b <!-- --> end`,
  String.raw`\# not a heading`,
  // token-spaced-code
  "np    .    array    (    x    )",
  // trailing-spaces and blank-runs; an empty heading keeps its space
  "trailing blanks  \t\n# \n\n\n\nafter the blank run",
  // table-code-pipes: Calibre's backslash before a pipe goes from code in a table
  "| `x\\|\\|y` |\n| --- |\n| `a\\\\\\|b` |",
  // code the rules leave alone: a fence, an indented block, one in a list inside a quote
  "```text\n**kept** &lt; \\# kept\n```",
  "prose\n\n    **kept** &amp; `kept`\n\n",
  "> - item\n>\n>         **kept** \\[kept\\]",
].join("\n\n");
