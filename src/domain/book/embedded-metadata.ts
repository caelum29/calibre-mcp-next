// The title and authors a file carries itself (#33): an EPUB's OPF `dc:title` and `dc:creator`,
// a PDF's document info as poppler's pdfinfo reports it. Untrusted input, scanned in linear time
// (outline/markup-tags.ts): only entities are decoded, nothing else is interpreted.
import { markupTags, type MarkupTag } from "../outline/markup-tags.js";
import type { EmbeddedMetadata } from "./file-probe.js";

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

/** XML text with its entities decoded and its whitespace collapsed; an unknown entity stays as written. */
function xmlText(raw: string): string {
  const decoded = raw.replaceAll(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES.get(name) ?? whole;
  });
  return decoded.replaceAll(/\s+/g, " ").trim();
}

/** The text of each element named `name`, in document order, in one pass; an unclosed one is skipped. */
function elementTexts(opf: string, tags: readonly MarkupTag[], name: string): string[] {
  const texts: string[] = [];
  let openEnd: number | undefined;
  for (const tag of tags) {
    if (tag.name !== name) continue;
    if (!tag.closing) {
      openEnd = tag.attrs.endsWith("/") ? undefined : tag.end;
      continue;
    }
    const text = openEnd === undefined ? "" : xmlText(opf.slice(openEnd, tag.start));
    if (text) texts.push(text);
    openEnd = undefined;
  }
  return texts;
}

/** Only the parts a file has: a blank title or no authors stay out. */
function metadataOf(title: string | undefined, authors: string[]): EmbeddedMetadata {
  const metadata: EmbeddedMetadata = {};
  if (title) metadata.title = title;
  if (authors.length > 0) metadata.authors = authors;
  return metadata;
}

/** The first `dc:title` and every `dc:creator` of an OPF package document. */
export function parseOpfMetadata(opf: string): EmbeddedMetadata {
  const tags = markupTags(opf);
  return metadataOf(elementTexts(opf, tags, "dc:title")[0], elementTexts(opf, tags, "dc:creator"));
}

/** The value of one `Key:   value` line of a pdfinfo report, trimmed; undefined when absent. */
function infoLine(report: string, key: string): string | undefined {
  const line = report.split("\n").find((l) => l.startsWith(`${key}:`));
  return line?.slice(key.length + 1).trim();
}

/** The `Title:` and `Author:` lines of a pdfinfo report; authors split on `;` and `&`. */
export function parsePdfInfo(report: string): EmbeddedMetadata {
  const authors = (infoLine(report, "Author") ?? "")
    .split(/[;&]/)
    .map((a) => a.trim())
    .filter(Boolean);
  return metadataOf(infoLine(report, "Title"), authors);
}
