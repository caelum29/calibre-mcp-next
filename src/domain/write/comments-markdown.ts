// The Markdown a call writes as a Book's Comments (ADR-0045), as the HTML Calibre stores: the mirror of
// the read view of #472. One non-empty line is one paragraph, a run of `- ` lines one list, `**bold**`,
// `*italic*` and `[text](url)` for web and mail links; everything else, HTML typed in it included, is
// text and escaped. The result starts with `<`, so Calibre returns it unchanged in both read paths. Pure.

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

/** `text` with every character HTML gives a meaning escaped, so typed markup stays text. */
const escaped = (text: string): string => text.replaceAll(/[&<>"']/g, (c) => ESCAPES.get(c) ?? c);

/** `[text](target)` where it starts: the text holds no `]`, the target no blank or `)`. */
const LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/y;

/** Links the model may write, as the read view shows them; any other scheme stays text. */
const FOLLOWABLE = /^(?:https?:|mailto:)/i;

/** One inline construct found at a position: its HTML and where the text goes on after it. */
interface Inline {
  html: string;
  end: number;
}

/** A link to a followable target starting at `at`. */
function linkAt(text: string, at: number): Inline | undefined {
  LINK.lastIndex = at;
  const [whole, label = "", target = ""] = LINK.exec(text) ?? [];
  if (whole === undefined || !FOLLOWABLE.test(target)) return undefined;
  return { html: `<a href="${escaped(target)}">${inlineHtml(label)}</a>`, end: at + whole.length };
}

const isBlank = (char: string | undefined): boolean => char === undefined || /\s/.test(char);

/** Whether `mark` closes at `at`: after a non-blank, and a single `*` not part of `**`. */
function closesAt(text: string, at: number, mark: string): boolean {
  if (!text.startsWith(mark, at) || isBlank(text[at - 1])) return false;
  return mark === "**" || (text[at - 1] !== "*" && text[at + 1] !== "*");
}

/** An emphasis: its Markdown mark and the tag it becomes. */
interface Emphasis {
  mark: string;
  tag: string;
}

const BOLD: Emphasis = { mark: "**", tag: "b" };
const ITALIC: Emphasis = { mark: "*", tag: "i" };

/** `mark`-wrapped text starting at `at` as `tag`, when the mark opens before a non-blank and closes later. */
function emphasisAt(text: string, at: number, { mark, tag }: Emphasis): Inline | undefined {
  const start = at + mark.length;
  if (!text.startsWith(mark, at) || isBlank(text[start])) return undefined;
  for (let close = text.indexOf(mark, start + 1); close !== -1; close = text.indexOf(mark, close + 1)) {
    if (closesAt(text, close, mark)) {
      return { html: `<${tag}>${inlineHtml(text.slice(start, close))}</${tag}>`, end: close + mark.length };
    }
  }
  return undefined;
}

/** The construct that starts at `at`, if any: a link, bold, then italic. */
function inlineAt(text: string, at: number): Inline | undefined {
  if (text[at] === "[") return linkAt(text, at);
  if (text[at] !== "*") return undefined;
  return emphasisAt(text, at, BOLD) ?? (text[at + 1] === "*" ? undefined : emphasisAt(text, at, ITALIC));
}

/** One line's text as HTML: its constructs as tags, the rest escaped. */
function inlineHtml(text: string): string {
  let html = "";
  let at = 0;
  while (at < text.length) {
    const found = inlineAt(text, at);
    if (found === undefined) {
      html += escaped(text.charAt(at));
      at += 1;
    } else {
      html += found.html;
      at = found.end;
    }
  }
  return html;
}

const ITEM = "- ";

/** Each line as the read view shows it: blanks collapsed, ends trimmed, empty lines dropped. */
const linesOf = (markdown: string): string[] =>
  markdown
    .split(/\r?\n/)
    .map((line) => line.replaceAll(/\s+/g, " ").trim())
    .filter((line) => line !== "");

/** The lines as blocks: a paragraph per line, one list per run of items. */
function blocksOf(lines: readonly string[]): string[] {
  const blocks: string[] = [];
  let items: string[] = [];
  const closeList = (): void => {
    if (items.length > 0) blocks.push(`<ul>${items.join("")}</ul>`);
    items = [];
  };
  for (const line of lines) {
    if (line.startsWith(ITEM)) {
      items.push(`<li>${inlineHtml(line.slice(ITEM.length))}</li>`);
    } else {
      closeList();
      blocks.push(`<p>${inlineHtml(line)}</p>`);
    }
  }
  closeList();
  return blocks;
}

/** `markdown` as the HTML to store as Comments; "" (a clear) when it holds only whitespace. */
export function commentsHtml(markdown: string): string {
  return blocksOf(linesOf(markdown)).join("\n");
}
