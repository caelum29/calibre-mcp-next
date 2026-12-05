// A linear-time tag scanner for the EPUB and pdftohtml markup the Outline reads (#22 review). The
// old regexes (`<item\b[^>]*>`, `<a\b…>([\s\S]*?)</a>`) rescanned to the end of the text from every
// unclosed tag, so a hostile nav or OPF of a few megabytes stalled the server for hours. Here each
// `<` and `>` is found once: a `<` with another `<` before its `>` is text, not a tag.

/** One tag: `<name attrs>`, `</name>` or `<name/>`. */
export interface MarkupTag {
  /** Lower-case element name; "" for anything that is not a name (`<!-- -->`, `< 3`). */
  name: string;
  closing: boolean;
  /** Everything between the name and `>`, for attribute lookups; ends with `/` when self-closing. */
  attrs: string;
  /** Offset of the `<`. */
  start: number;
  /** Offset just past the `>`. */
  end: number;
}

const NAME = /^(\/?)([A-Za-z][\w:.-]*)/;

function tagAt(xml: string, start: number, gt: number): MarkupTag {
  const inner = xml.slice(start + 1, gt);
  const m = NAME.exec(inner);
  if (!m) return { name: "", closing: false, attrs: inner, start, end: gt + 1 };
  const [whole, slash = "", name = ""] = m;
  return { name: name.toLowerCase(), closing: slash === "/", attrs: inner.slice(whole.length), start, end: gt + 1 };
}

/** Every tag of `xml`, in document order. Unclosed tags are skipped; never throws. */
export function markupTags(xml: string): MarkupTag[] {
  const tags: MarkupTag[] = [];
  let pos = 0;
  let gt = -2; // the next `>` at or after the current `<`; found once, reused while ahead
  for (;;) {
    const lt = xml.indexOf("<", pos);
    if (lt === -1) break;
    if (gt !== -1 && gt <= lt) gt = xml.indexOf(">", lt + 1);
    if (gt === -1) break; // no `>` left: nothing after this can be a tag
    const nextLt = xml.indexOf("<", lt + 1);
    if (nextLt !== -1 && nextLt < gt) {
      pos = nextLt; // this `<` never closes before the next one opens
      continue;
    }
    tags.push(tagAt(xml, lt, gt));
    pos = gt + 1;
  }
  return tags;
}

/** `html` without its tags, each tag replaced by `joiner`. Linear, like {@link markupTags}. */
export function withoutTags(html: string, joiner: string): string {
  let out = "";
  let pos = 0;
  for (const tag of markupTags(html)) {
    out += html.slice(pos, tag.start) + joiner;
    pos = tag.end;
  }
  return out + html.slice(pos);
}

/** `html` with each `<!-- … -->` replaced by `joiner`; an unclosed comment stays as text. Linear. */
export function withoutComments(html: string, joiner: string): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const open = html.indexOf("<!--", pos);
    if (open === -1) break;
    const close = html.indexOf("-->", open + 4);
    if (close === -1) break; // no `-->` left: no later comment closes either
    out += html.slice(pos, open) + joiner;
    pos = close + 3;
  }
  return out + html.slice(pos);
}

/** Index of the first `</name>` after `from`, or -1. */
function closingTagIndex(tags: readonly MarkupTag[], from: number, name: string): number {
  for (let i = from + 1; i < tags.length; i++) {
    const tag = tags[i];
    if (tag?.closing && tag.name === name) return i;
  }
  return -1;
}

/**
 * `html` with its comments and tags replaced by `joiner`, and each element named in `hidden`
 * (`script`, `style`, `head`) dropped with its content. An element that never closes loses only its tag.
 * Linear, like {@link markupTags}: comments go first, so a `>` inside one ends nothing.
 */
export function visibleText(html: string, hidden: ReadonlySet<string>, joiner: string): string {
  const text = withoutComments(html, joiner);
  const tags = markupTags(text);
  const unclosed = new Set<string>(); // no `</name>` ahead: later openers of `name` skip the search
  let out = "";
  let pos = 0;
  for (let i = 0; i < tags.length; i++) {
    const tag = tags[i];
    if (!tag) continue; // unreachable: `i` indexes `tags`
    out += text.slice(pos, tag.start) + joiner;
    pos = tag.end;
    if (tag.closing || !hidden.has(tag.name) || unclosed.has(tag.name)) continue;
    const close = closingTagIndex(tags, i, tag.name);
    if (close === -1) {
      unclosed.add(tag.name);
      continue;
    }
    i = close; // the element's content and its close tag go with the one joiner
    pos = tags[close]?.end ?? pos;
  }
  return out + text.slice(pos);
}

/** The opening tags named `name`, lower case. */
export const openTags = (tags: readonly MarkupTag[], name: string): MarkupTag[] =>
  tags.filter((t) => t.name === name && !t.closing);
