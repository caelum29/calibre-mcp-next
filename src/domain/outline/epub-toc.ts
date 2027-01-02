// EPUB table of contents (nav.xhtml / NCX) → chapter spans (#135). The authored TOC names
// real chapters and points at real spine documents, but ebook-convert flattens the spine
// into one text blob. Instead of changing that text (every char offset of an indexed EPUB
// would shift), each spine document is located in the flat text by its own leading words
// ("anchoring"), and TOC hrefs resolve through those anchors. Pure and SDK-free — the zip
// IO lives in src/calibre/epub-toc.ts.

import { resolveHref } from "./epub-package.js";
import { markupTags, openTags, visibleText, withoutTags, type MarkupTag } from "./markup-tags.js";
import type { ChapterSpan } from "./chapters.js";
import { decodeEntities, findTitleLine, MAX_CHAPTERS, PART_TITLE, pickChapterLevel } from "./pdf-outline.js";

/** One TOC entry, in document order. */
export interface TocEntry {
  title: string;
  /** Nesting depth, 1 = top level. */
  level: number;
  /** Zip-internal spine document href (fragment stripped). */
  href: string;
  /** `#fragment` target inside the document, when the entry has one. */
  fragment?: string;
}

/** Where a spine document starts in the extracted text (spine order, anchored docs only). */
export interface SpineAnchor {
  href: string;
  start: number;
}

/** What the extractor records for an EPUB: its TOC plus the spine anchors in the final text. */
export interface EpubToc {
  entries: TocEntry[];
  anchors: SpineAnchor[];
}

/** One spine document's HTML, spine order implied by array index. */
export interface SpineHtml {
  href: string;
  html: string;
}

/** TOC document locations named by the OPF — EPUB 3 nav and/or EPUB 2 NCX (zip-internal). */
export interface OpfTocRefs {
  nav?: string;
  ncx?: string;
}

const attr = (tag: string, name: string): string | undefined =>
  new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i")
    .exec(tag)
    ?.slice(1)
    .find((v) => v !== undefined);

/** Locate the TOC documents in the OPF manifest (nav by `properties="nav"`, NCX by spine `toc` or media type). */
export function parseOpfTocRefs(opfXml: string, opfPath: string): OpfTocRefs {
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
  const tags = markupTags(opfXml);
  const ncxId = attr(openTags(tags, "spine")[0]?.attrs ?? "", "toc");
  const refs: OpfTocRefs = {};
  for (const { attrs: tag } of openTags(tags, "item")) {
    const href = attr(tag, "href");
    if (!href) continue;
    const resolved = resolveHref(opfDir, safeDecode(href));
    if (!refs.nav && /(?:^|\s)nav(?:\s|$)/.test(attr(tag, "properties") ?? "")) refs.nav = resolved;
    if (!refs.ncx && (attr(tag, "id") === ncxId || attr(tag, "media-type") === "application/x-dtbncx+xml")) {
      refs.ncx = resolved;
    }
  }
  return refs;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A TOC target: zip-internal doc path plus optional fragment. */
interface HrefTarget {
  href: string;
  fragment?: string;
}

/** Split a TOC href into a zip-internal doc path (relative to the TOC doc) + fragment. */
function splitHref(raw: string, tocDir: string): HrefTarget | null {
  const hash = raw.indexOf("#");
  const file = hash === -1 ? raw : raw.slice(0, hash);
  const fragment = hash === -1 ? "" : raw.slice(hash + 1);
  if (!file || /^[a-z][a-z0-9+.-]*:/i.test(file)) return null; // external link / in-TOC jump
  const target: HrefTarget = { href: resolveHref(tocDir, safeDecode(file)) };
  if (fragment) target.fragment = safeDecode(fragment);
  return target;
}

const cleanTitle = (html: string): string => decodeEntities(withoutTags(html, " ")).replaceAll(/\s+/g, " ").trim();

const dirOf = (p: string): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/**
 * Parse an EPUB 3 nav document's `<nav epub:type="toc">` into flat entries. Level = `<ol>`
 * nesting depth. Tolerant: no toc nav, junk, or truncated markup yields what could be read.
 */
export function parseNavToc(xhtml: string, navPath: string): TocEntry[] {
  const tags = markupTags(xhtml);
  // The toc nav, not the landmarks/page-list navs that share the document.
  const navs = elements(tags, "nav");
  const toc = navs.find((n) => /\btype\s*=\s*["'][^"']*\btoc\b/i.test(n.attrs)) ?? navs[0];
  if (!toc) return [];
  const dir = dirOf(navPath);
  const out: TocEntry[] = [];
  let depth = 0;
  let anchor: { attrs: string; bodyStart: number } | null = null;
  for (const tag of tags) {
    if (tag.start < toc.bodyStart || tag.end > toc.bodyEnd) continue;
    if (tag.name === "ol") depth = tag.closing ? Math.max(0, depth - 1) : depth + 1;
    else if (tag.name === "a" && !tag.closing) anchor = { attrs: tag.attrs, bodyStart: tag.end };
    else if (tag.name === "a" && anchor) {
      const href = attr(anchor.attrs, "href");
      const title = cleanTitle(xhtml.slice(anchor.bodyStart, tag.start));
      const target = href ? splitHref(href, dir) : null;
      if (title && target) out.push({ title, level: Math.max(1, depth), ...target });
      anchor = null;
    }
  }
  return out;
}

/** An element's opening attributes and the span of its body, between its open and close tags. */
interface Element {
  attrs: string;
  bodyStart: number;
  bodyEnd: number;
}

/** Every closed `<name …>…</name>` element, outermost-first by start; nesting is not tracked. */
function elements(tags: readonly MarkupTag[], name: string): Element[] {
  const out: Element[] = [];
  let open: MarkupTag | null = null;
  for (const tag of tags) {
    if (tag.name !== name) continue;
    if (!tag.closing) open ??= tag;
    else if (open) {
      out.push({ attrs: open.attrs, bodyStart: open.end, bodyEnd: tag.start });
      open = null;
    }
  }
  return out;
}

/** Cleaned `<text>` of an NCX `<navLabel>` body. */
function ncxLabelTitle(labelHtml: string): string {
  const [text] = elements(markupTags(labelHtml), "text");
  return cleanTitle(text ? labelHtml.slice(text.bodyStart, text.bodyEnd) : "");
}

/** Resolved target of an NCX `<content src>` tag's attributes, or null when absent/external. */
function ncxTarget(contentAttrs: string, dir: string): HrefTarget | null {
  const src = attr(contentAttrs, "src");
  return src ? splitHref(src, dir) : null;
}

/**
 * Parse an EPUB 2 NCX `<navMap>` into flat entries. Level = `<navPoint>` nesting depth.
 * Tolerant like {@link parseNavToc}.
 */
export function parseNcxToc(xml: string, ncxPath: string): TocEntry[] {
  const tags = markupTags(xml);
  // the navMap's body, to its close or (truncated file) to the end
  const mapOpen = openTags(tags, "navmap")[0];
  if (!mapOpen) return [];
  const mapClose = tags.find((t) => t.name === "navmap" && t.closing && t.start >= mapOpen.end);
  const mapEnd = mapClose?.start ?? xml.length;
  const walk: NcxWalk = { xml, dir: dirOf(ncxPath), out: [], depth: 0, pending: null, label: null };
  for (const tag of tags) {
    if (tag.start >= mapOpen.end && tag.end <= mapEnd) ncxStep(walk, tag);
  }
  return walk.out;
}

/** Where an NCX walk stands: depth, the navPoint waiting for its content, an open label. */
interface NcxWalk {
  xml: string;
  dir: string;
  out: TocEntry[];
  depth: number;
  // A navPoint's own label + content precede its children, so open-tag order is document order.
  pending: { level: number; title?: string } | null;
  /** Body start of the open <navLabel>. */
  label: number | null;
}

/** One tag of the navMap. */
function ncxStep(walk: NcxWalk, tag: MarkupTag): void {
  if (tag.name === "navpoint") {
    walk.depth = tag.closing ? Math.max(0, walk.depth - 1) : walk.depth + 1;
    walk.pending = tag.closing ? null : { level: walk.depth };
  } else if (tag.name === "navlabel") {
    ncxLabel(walk, tag);
  } else if (tag.name === "content" && !tag.closing && walk.pending?.title) {
    const target = ncxTarget(tag.attrs, walk.dir);
    if (target) walk.out.push({ title: walk.pending.title, level: walk.pending.level, ...target });
    walk.pending = null;
  }
}

/** A <navLabel> opens or closes; the first label of a navPoint is its title. */
function ncxLabel(walk: NcxWalk, tag: MarkupTag): void {
  if (!tag.closing) {
    walk.label = tag.end;
    return;
  }
  if (walk.label === null) return;
  if (walk.pending && walk.pending.title === undefined) {
    walk.pending.title = ncxLabelTitle(walk.xml.slice(walk.label, tag.start));
  }
  walk.label = null;
}

/** Prefer the EPUB 3 nav; fall back to the NCX when the nav is absent or yields nothing. */
export function pickToc(nav: TocEntry[], ncx: TocEntry[]): TocEntry[] {
  return nav.length > 0 ? nav : ncx;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
// Per-code-point fold results: a Cyrillic book repeats ~70 distinct letters a million times.
const FOLD_CACHE = new Map<string, string>();

/** Folded text plus, per folded char, its offset in the original. */
interface FoldedText {
  folded: string;
  map: number[];
}

/**
 * Letters+digits-only, lowercased, NFKC form of `text` plus a map from each kept char back
 * to its offset in `text`. Whitespace and markup differ between the spine HTML and the
 * converted Markdown (`\!` escapes, `**` emphasis, `#` headings); the letters do not.
 */
function foldWithMap(text: string): FoldedText {
  let folded = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0; // a code point is never empty
    // ASCII fast path; everything else goes through NFKC + Unicode letter/number classes.
    if (code < 0x80) {
      if ((code >= 48 && code <= 57) || (code >= 97 && code <= 122)) {
        folded += ch;
        map.push(i);
      } else if (code >= 65 && code <= 90) {
        folded += String.fromCharCode(code + 32);
        map.push(i);
      }
    } else {
      let f = FOLD_CACHE.get(ch);
      if (f === undefined) {
        f = Array.from(ch.normalize("NFKC").toLowerCase())
          .filter((c) => LETTER_OR_DIGIT.test(c))
          .join("");
        FOLD_CACHE.set(ch, f);
      }
      for (let k = 0; k < f.length; k++) map.push(i);
      folded += f;
    }
    i += ch.length;
  }
  return { folded, map };
}

// Elements whose content is never visible text.
const HIDDEN: ReadonlySet<string> = new Set(["script", "style", "head"]);

/** Visible body text of a spine document (head, scripts, styles, comments and tags dropped). */
function bodyText(html: string): string {
  const body = markupTags(html).find((t) => t.name === "body" && !t.closing);
  return decodeEntities(visibleText(body ? html.slice(body.end) : html, HIDDEN, " "));
}

// Probe = this many folded chars from a doc's start. Long enough that a chapter opening
// is not also a TOC line ("chapter1introduction" + body words), short enough to fit before
// an inline figure marker or footnote breaks the run.
const PROBE_CHARS = 48;
// A doc with less text than this (cover, image-only page) can't be told apart — skip it.
const MIN_PROBE_CHARS = 16;
// Later probe positions tried when the opening doesn't match (a figure marker or a heading
// the converter rendered differently sits there); the anchor then lands slightly late.
const PROBE_OFFSETS = [0, 48, 160];

/**
 * Locate each spine document's start in the extracted text, in spine order. A document is
 * found by its leading words, searched forward from the previous anchor so the TOC page or
 * an earlier cross-reference can't capture it. Docs that can't be found are left out —
 * TOC entries pointing at them then drop (or ride on a fragment-free neighbour).
 */
export function anchorSpineDocs(text: string, docs: SpineHtml[]): SpineAnchor[] {
  const { folded, map } = foldWithMap(text);
  const anchors: SpineAnchor[] = [];
  let from = 0;
  for (const doc of docs) {
    const probeSrc = foldWithMap(bodyText(doc.html)).folded;
    if (probeSrc.length < MIN_PROBE_CHARS) continue;
    for (const off of PROBE_OFFSETS) {
      if (off > 0 && off + MIN_PROBE_CHARS > probeSrc.length) break;
      const probe = probeSrc.slice(off, off + PROBE_CHARS);
      const at = folded.indexOf(probe, from);
      if (at === -1) continue;
      // Snap back to the line start so the anchor includes the heading's own "# " prefix.
      const offset = map[at];
      if (offset === undefined) continue; // unreachable: `at` indexes the folded text
      const start = lineStartAt(text, offset);
      const last = anchors.at(-1);
      if (!last || start > last.start) {
        anchors.push({ href: doc.href, start });
      }
      from = at + probe.length;
      break;
    }
  }
  return anchors;
}

/** Where the line that holds `offset` starts. */
export function lineStartAt(text: string, offset: number): number {
  return text.lastIndexOf("\n", offset - 1) + 1;
}

/** Recognizes a numbered chapter title ("Chapter 3", "Глава 3."); injected to keep this module cycle-free. */
export type ChapterTitleTest = (title: string) => boolean;

// An entry whose children include this many numbered chapters is a part wrapper, whatever
// its own title says ("Раздел I", "Book One", "I. Foundations") — EPUB TOCs nest chapters
// under parts far more often than PDF outlines do.
const MIN_NUMBERED_CHILDREN = 2;

/**
 * The part test of EPUB TOCs: a "Part N" title, or children of which at least two are numbered
 * chapters (per `isChapterTitle`). Shared with the Outline's Front matter end (#127).
 */
export function isTocPart(isChapterTitle: ChapterTitleTest) {
  return (entry: { title: string }, kids: readonly { title: string }[]): boolean =>
    PART_TITLE.test(entry.title) || kids.filter((k) => isChapterTitle(k.title)).length >= MIN_NUMBERED_CHILDREN;
}

/** Start offset per picked TOC entry: its doc anchor, or its title line inside that doc. */
function chapterStarts(text: string, toc: EpubToc, picked: TocEntry[]): { heading: string; startChar: number }[] {
  const docIndex = new Map(toc.anchors.map((a, i) => [a.href, i]));

  const starts: { heading: string; startChar: number; last: number }[] = [];
  for (const e of picked) {
    const di = docIndex.get(e.href);
    if (di === undefined) continue; // points at a doc that wasn't anchored
    const anchor = toc.anchors[di];
    if (anchor === undefined) continue; // unreachable: di indexes toc.anchors
    const docStart = anchor.start;
    const docEnd = toc.anchors[di + 1]?.start ?? text.length;
    const prev = starts.at(-1);
    // Mid-doc target: search past the previous chapter so two entries can't share a heading.
    const from = prev && prev.startChar >= docStart ? prev.last + 1 : docStart;
    const found = e.fragment ? findTitleLine(text, { start: from, end: docEnd }, e.title) : null;
    const startChar = found?.start ?? docStart;
    if (prev && startChar <= prev.startChar) continue;
    starts.push({ heading: e.title, startChar, last: found?.last ?? startChar });
  }
  return starts;
}

/**
 * Map an EPUB TOC onto chapter spans over the extracted text, or null when unusable (no
 * plausible chapter level, or < 2 entries resolve) — the caller then falls back to the
 * text detectors. Chapter-level selection is the PDF-outline rule (leading front matter
 * dropped, parts expanded, wrapper levels descended), plus: any entry whose children are
 * numbered chapters (per `isChapterTitle`) is a part and expands too. An entry starts at its spine doc's
 * anchor; a `#fragment` entry snaps to its title line inside that doc and degrades to the
 * doc start when the title isn't found (then de-duplicated against its predecessor).
 */
export function epubTocChapters(
  text: string,
  toc: EpubToc,
  isChapterTitle: ChapterTitleTest = () => false,
): ChapterSpan[] | null {
  if (toc.anchors.length < 2) return null;
  const picked = pickChapterLevel(toc.entries, isTocPart(isChapterTitle));
  const starts = chapterStarts(text, toc, picked);
  if (starts.length < 2 || starts.length > MAX_CHAPTERS) return null;

  return starts.map((s, i) => ({
    n: i + 1,
    heading: s.heading,
    startChar: s.startChar,
    endChar: starts[i + 1]?.startChar ?? text.length,
  }));
}
