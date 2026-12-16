// The attributes of one tag for the Comments sanitiser (ADR-0049), read from the text the markup
// scanner leaves between a tag's name and its `>`, in one linear pass, and the one attribute it
// keeps: a link's href, for http(s) and mailto only.
import { decodeReferences, escapeAttribute } from "./escape.js";

/** One attribute as written: its name in lower case and its value, "" when it has none. */
export interface Attribute {
  name: string;
  value: string;
}

const isSpace = (char: string): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";

/** Where the run of characters that are not `stop` ends, from `from`. */
function runEnd(text: string, from: number, stop: (char: string) => boolean): number {
  let at = from;
  while (at < text.length && !stop(text.charAt(at))) at += 1;
  return at;
}

/** An attribute value and the offset just past it. */
interface ValueSpan {
  value: string;
  end: number;
}

/** The value that starts at `from` (quoted or bare) and where it ends. */
function valueAt(text: string, from: number): ValueSpan {
  const quote = text.charAt(from);
  if (quote === '"' || quote === "'") {
    const close = text.indexOf(quote, from + 1);
    const end = close === -1 ? text.length : close;
    return { value: text.slice(from + 1, end), end: end + 1 };
  }
  const end = runEnd(text, from, isSpace);
  return { value: text.slice(from, end), end };
}

/** The attributes of `attrs`, the text after a tag's name, in order. */
export function attributesOf(attrs: string): Attribute[] {
  const found: Attribute[] = [];
  let at = 0;
  while (at < attrs.length) {
    const start = runEnd(attrs, at, (char) => !isSpace(char) && char !== "/");
    const nameEnd = runEnd(attrs, start, (char) => isSpace(char) || char === "/" || char === "=");
    if (nameEnd === start) break; // nothing left but separators
    const afterName = runEnd(attrs, nameEnd, (char) => !isSpace(char));
    const name = attrs.slice(start, nameEnd).toLowerCase();
    if (attrs.charAt(afterName) !== "=") {
      found.push({ name, value: "" });
      at = nameEnd;
      continue;
    }
    const { value, end } = valueAt(
      attrs,
      runEnd(attrs, afterName + 1, (char) => !isSpace(char)),
    );
    found.push({ name, value });
    at = end;
  }
  return found;
}

/** A C0 control or a space, which a browser strips from a URL's ends. */
const isEdge = (char: string): boolean => (char.codePointAt(0) ?? 0) <= 0x20;

/** `url` without the C0 controls and spaces at its ends. */
function trimmedUrl(url: string): string {
  const start = runEnd(url, 0, (char) => !isEdge(char));
  let end = url.length;
  while (end > start && isEdge(url.charAt(end - 1))) end -= 1;
  return url.slice(start, end);
}

/** A browser drops tabs and line breaks anywhere in a URL. */
const INSIDE = /[\t\n\r]/g;

const KEPT_SCHEME = /^(?:https?|mailto):/;
const SCHEME = /^[a-z][a-z\d+.-]*:/;

/** A link's href as the sanitiser writes it, `href="…"`, or the name of what it removed. */
export type Href = { ok: true; attribute: string } | { ok: false; removed: string };

/**
 * The href to keep for `value`, decoded as a browser reads it, when it is an http(s) or mailto link;
 * else what was removed, named by its scheme (`href=javascript:`) or `href=` when it has none.
 */
export function hrefOf(value: string): Href {
  const url = trimmedUrl(decodeReferences(value)).replaceAll(INSIDE, "");
  const lower = url.toLowerCase();
  if (KEPT_SCHEME.test(lower)) return { ok: true, attribute: ` href="${escapeAttribute(url)}"` };
  return { ok: false, removed: `href=${SCHEME.exec(lower)?.[0] ?? ""}` };
}
