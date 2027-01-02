// The headings of a Book text as ebook-convert writes them (ATX lines), with their depth and words: what the
// Front matter rules and the end of an EPUB section read.
import type { ConverterLabel } from "../../book-text/converter-label.js";
import { linesOf, proseLines } from "./prose-lines.js";

const ATX = /^(#{1,6})\s+(.+?)\s*#*$/;

/** One heading line: its number of `#`, its words and where it starts. */
export interface Heading {
  depth: number;
  title: string;
  start: number;
}

/** Strip Markdown emphasis/escapes that EPUB→Markdown conversion wraps headings in. */
export function cleanHeading(raw: string): string {
  return raw
    .replaceAll(/\\(.)/g, "$1")
    .replaceAll(/[*_]+/g, " ") // "CHAPTER 1**Routing**" → "CHAPTER 1 Routing"
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/^\[\s*(.*?)\s*\]$/, "$1"); // "[ 1 ]" chapter-number boxes
}

/** Depth and cleaned title of an ATX heading line; null when it is not one or has no letters/digits. */
function parseAtx(line: string): Pick<Heading, "depth" | "title"> | null {
  const m = ATX.exec(line);
  if (!m) return null;
  const [, hashes = "", rawTitle = ""] = m;
  const title = cleanHeading(rawTitle);
  return /\p{L}|\d/u.test(title) ? { depth: hashes.length, title } : null;
}

/** The ATX headings of the prose lines, with offsets. */
export function scanHeadings(text: string, converter: ConverterLabel | undefined): Heading[] {
  return proseLines(linesOf(text), converter).flatMap((line) => {
    const heading = parseAtx(line.text);
    return heading ? [{ ...heading, start: line.start }] : [];
  });
}
