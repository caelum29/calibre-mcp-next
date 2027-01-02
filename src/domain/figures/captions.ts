// Finds the Captions in a PDF's raw text: the line that names a Figure ("Figure 1-1. …", "Рис. 15.7 …") and the
// lines it wraps onto. The patterns are a constant on purpose: a new one is a code change with its tests.
// Ported from the Old server's src/domain/figures/captions.ts.

/** A Caption found in extracted page text. */
export interface Caption {
  /** 1-based PDF page the caption line sits on. */
  page: number;
  /** Figure label as printed (`1-1`, `15.7`): separators vary, so it stays a string. */
  label: string;
  /** Caption text after the label, wrapped lines joined; empty for a label-only Figure. */
  text: string;
}

/** A matched caption line: its label and the text after it on that line. */
interface CaptionHead {
  label: string;
  text: string;
}

// The separator after the number tells a caption ("Figure 1-1. The daily route…") from an in-text reference
// ("Figure 1-1 illustrates…"). Publishers use `.`, `:` or a spaced dash; the space is required, so that the label's
// own hyphen never reads as one. A leading \f is real: pdftotext starts each page with a form feed, and a caption
// can be a page's first line.
// Russian: `Рис. 15.7.`, `рис.15.7` without a space, `Рисунок 3. …`.
const RU_PATTERN = /^[\f\s]*(?:Рис(?:унок)?|рис(?:унок)?)\.?\s?(\d+(?:[.,–-]\d+)?)\.?\s*[–—-]?\s*(.*)$/u;

const CAPTION_PATTERNS: readonly RegExp[] = [
  // (?!\d) keeps a dotted label whole: "Figure 4.1 and…" must not backtrack into label "4", separator "." and
  // text "1 and…", which is an in-text reference and no caption.
  /^[\f\s]*(?:Figure|FIGURE|Fig\.)\s?(\d+(?:[-–.]\d+)?[a-z]?)\s*(?:[.:](?!\d)|\s[–—-])\s*(.*)$/u,
  // A wide gap (2+ spaces or a tab) in place of the separator. Text that starts lowercase there is an in-text
  // reference ("Figure 2.12  displays…").
  /^[\f\s]*(?:Figure|FIGURE|Fig\.)\s?(\d+(?:[-–.]\d+)?[a-z]?)(?:[ \t]{2,})(?![a-zа-яё])(\S.*)$/u,
  RU_PATTERN,
];

// An in-text reference that wraps to the start of a line looks like a caption ("Figure 2.10. This route…", where the
// `.` ends the referring sentence). The line before tells them apart: a caption follows a blank line or a finished
// sentence, a wrapped reference follows prose that runs on. Short run-on lines are labels inside a diagram, not
// prose, hence the length (calibre-mcp #116).
const PROSE_LINE_MIN = 40;
const RUNS_ON = /[a-zа-яё,;\-–—¬­]\s*$/u;

/** True when `prevLine` is a wrapped prose line whose sentence continues into the next. */
function runsOnIntoNextLine(prevLine: string): boolean {
  const prev = prevLine.replace(/\s+$/u, "");
  return prev.length >= PROSE_LINE_MIN && RUNS_ON.test(prev);
}

/** Split extracted PDF text into pages on the form feeds pdftotext emits. */
export function splitPages(text: string): string[] {
  return text.split("\f");
}

// "Figure 2.10" alone on its line, its text on the next one or nowhere near.
const BARE_LABEL = /^[\f\s]*(?:Figure|FIGURE|Fig\.)\s?(\d+(?:[-–.]\d+)?[a-z]?)\s*$/u;
// Text that opens on closing punctuation is the referring sentence running on past the label: in "(см.\nрис. 11.10)
// или…" the period of "см." looks like the end of a sentence to the guard above.
const REFERENCE_TAIL = /^[)\]},;]/u;
// Russian captions start capitalised; "рис. 3.18 наглядно видно…" and "рис. 3.2 (справа)." are references. English
// keeps lowercase starts, as identifiers open real captions.
const RU_REFERENCE_TEXT = /^\(?[а-яё]/u;
/** A separator drawn from a symbol font, which lands in the Private Use Area. */
export const PUA_LEAD = /^[\uE000-\uF8FF]\s*/u;

// pdftotext breaks a caption at the column edge. A continuation starts lowercase or with "(", or follows a dangling
// function word; a block under a bare label is set in Title Case, so there any line continues until a full stop. A
// blank line or the next caption ends it, and so do the limits: a longer run is a paragraph.
const TERMINAL = /[.!?…]["'”»)]?$/u;
const DANGLING =
  /(?:^|\s)(?:a|an|the|of|and|or|to|for|in|on|with|by|from|at|as|into|via|its|their|that|which|и|или|в|во|на|для|с|со|по|из|к|о|об|от|при|а|но|что|как)$/iu;
const CONTINUES = /^[a-zа-яё(]/u;
const MAX_CONTINUATION_LINES = 3;
export const CAPTION_MAX = 300;

/** Scan extracted text (with `\f` page breaks) for Captions, in document order. */
export function scanCaptions(text: string): Caption[] {
  const captions = splitPages(text).flatMap((page, p) => {
    const lines = page.split("\n");
    return lines.flatMap((_, i) => {
      const hit = readCaption(lines, i);
      return hit ? [{ page: p + 1, ...hit }] : [];
    });
  });
  return dropStrayLabels(captions);
}

// A page with this many bare labels is a list of figures or the book's own index, not a page of figures.
const LABEL_LIST_PAGE_MIN = 4;

/**
 * Drop bare labels that are no Figures: one whose label has a real Caption elsewhere (the bare one is a reference or
 * an index entry), and every one on a page dense with them. Other label-only Figures stay.
 */
function dropStrayLabels(captions: Caption[]): Caption[] {
  const captioned = new Set(captions.flatMap((c) => (c.text === "" ? [] : [canonicalLabel(c.label)])));
  const labelOnlyPerPage = new Map<number, number>();
  for (const c of captions) {
    if (c.text === "") labelOnlyPerPage.set(c.page, (labelOnlyPerPage.get(c.page) ?? 0) + 1);
  }
  return captions.filter(
    (c) =>
      c.text !== "" ||
      (!captioned.has(canonicalLabel(c.label)) && (labelOnlyPerPage.get(c.page) ?? 0) < LABEL_LIST_PAGE_MIN),
  );
}

/** The form labels are compared in: separators vary within one book (`2-1`, `2.1`, `2–1`). */
export function canonicalLabel(label: string): string {
  return label.replaceAll(/[-–.,]/g, ".");
}

/** The Caption that starts at `lines[i]`, its continuation lines joined; null when none does. */
function readCaption(lines: string[], i: number): CaptionHead | null {
  const line = lines[i] ?? "";
  const prev = lines[i - 1];
  const head = matchCaptionLine(line, prev) ?? matchBareLabel(line, prev);
  if (!head) return null;
  if (head.text !== "") {
    const { text } = joinContinuation(lines, { text: head.text, next: i + 1, block: false });
    return { label: head.label, text: markCut(text) };
  }
  // "…is shown in\n\nFigure 12-32.": the period is the sentence's, so look for run-on prose past the blank line
  if (/\.\s*$/u.test(line) && runsOnIntoNextLine(previousNonBlank(lines, i))) return null;
  const following = (lines[i + 1] ?? "").trim();
  // a lowercase line under a bare label is a wrapped reference ("Figure 2.10\nshows…") or a label inside the diagram
  if (/^[a-zа-яё]/u.test(following)) return null;
  return { label: head.label, text: looksLikeBlockCaption(following) ? blockCaption(lines, i + 1) : "" };
}

/** Where the joining of a Caption's lines starts. */
interface CaptionStart {
  text: string;
  /** The line after the text so far. */
  next: number;
  /** A block under a bare label, whose full-width lines continue on any line. */
  block: boolean;
}

/** `text` with the lines that continue it, the line after them and how many were joined. */
function joinContinuation(lines: string[], start: CaptionStart): { text: string; next: number; joined: number } {
  let { text, next } = start;
  let joined = 0;
  let lastLength = text.length; // of the printed line joined last
  for (; joined < MAX_CONTINUATION_LINES; joined++) {
    if (text.length >= CAPTION_MAX || TERMINAL.test(text)) break;
    const line = (lines[next] ?? "").trim();
    if (endsBlock(line)) break;
    // A short Title Case line ("Pockets of Coat") followed by a sentence is a heading and prose, so a block
    // continues on a capitalised line only after a full-width one.
    const wrapped = start.block && lastLength >= BLOCK_WRAP_MIN;
    if (!wrapped && !CONTINUES.test(line) && !DANGLING.test(text)) break;
    text = joinLine(text, line);
    lastLength = line.length;
    next++;
  }
  return { text, next, joined };
}

/**
 * The Caption set as a block that starts at `lines[at]`, under its bare label. It is a short run that stands alone;
 * body prose after a label runs on past it, and then the Figure stays label-only.
 */
function blockCaption(lines: string[], at: number): string {
  const { text, next, joined } = joinContinuation(lines, {
    text: (lines[at] ?? "").trim(),
    next: at + 1,
    block: true,
  });
  const isolated = endsBlock((lines[next] ?? "").trim());
  const shortSentence = TERMINAL.test(text) && joined <= 1;
  return FIGURE_WORD.test(text) || !(isolated || shortSentence) ? "" : markCut(text);
}

/** Mark a cut Caption instead of ending silently mid-clause: over the cap, or on a dangling word. */
export function markCut(text: string): string {
  if (text.length > CAPTION_MAX) return `${text.slice(0, CAPTION_MAX - 1)}…`;
  return DANGLING.test(text) ? `${text}…` : text;
}

export const FIGURE_WORD = /^(?:Figure|FIGURE|Fig\.|Рис)/u;
/** Shortest line that reads as wrapped at the column edge rather than ending a title. */
const BLOCK_WRAP_MIN = 30;
// What else sits under a bare label: page numbers and entries of the book's index, image ids
// ("F07KD05"), admonitions, footnote links, lone words. A caption opens "Network…", "IDA Pro…", "P6 …" or "(a) …".
const CAPTION_START = /^(?:[A-ZА-ЯЁ][a-zа-яё]|[A-ZА-ЯЁ]+\d*[\s/-]|\([a-zа-я]\)\s)/u;
export const ADMONITION = /^(?:NOTE|TIP|WARNING|CAUTION|IMPORTANT|ПРИМЕЧАНИЕ|СОВЕТ|ВНИМАНИЕ|ПРЕДУПРЕЖДЕНИЕ)(?=\s|$)/u;
export const PAGE_LIST_TAIL = /\s\d[\d,\s–-]*$/u;

/** True when the line under a bare label reads as caption text, not page furniture. */
function looksLikeBlockCaption(line: string): boolean {
  return (
    CAPTION_START.test(line) &&
    !ADMONITION.test(line) &&
    !PAGE_LIST_TAIL.test(line) &&
    line.split(/[\s-]+/u).filter((w) => /\p{L}/u.test(w)).length >= 2
  );
}

/** A blank line or the next caption ends a caption's run of lines. */
function endsBlock(line: string): boolean {
  return line === "" || matchCaptionLine(line) !== null || BARE_LABEL.test(line);
}

/** A line that is only a Figure label; the run-on guard applies as for any caption. */
export function matchBareLabel(line: string, prevLine?: string): CaptionHead | null {
  if (prevLine !== undefined && runsOnIntoNextLine(prevLine)) return null;
  const m = BARE_LABEL.exec(line);
  return m ? { label: m[1] ?? "", text: "" } : null;
}

function previousNonBlank(lines: string[], i: number): string {
  return lines.slice(0, i).findLast((line) => line.trim() !== "") ?? "";
}

/** Join a wrapped line: soft hyphens and Russian word breaks go, English compounds keep their hyphen. */
export function joinLine(text: string, cont: string): string {
  if (/[¬\u00AD]$/u.test(text)) return text.slice(0, -1) + cont;
  if (/[а-яё]-$/u.test(text) && /^[а-яё]/u.test(cont)) return text.slice(0, -1) + cont;
  if (/[A-Za-z]-$/u.test(text) && /^[a-z]/u.test(cont)) return text + cont;
  return `${text} ${cont}`;
}

/** A longer line is prose that happens to start with "Figure …"; a caption's own line is short. */
const CAPTION_LINE_MAX = 300;

/**
 * Match one line against the caption patterns; null when it isn't a caption. `prevLine` is the line before it when
 * the caller has one (PDF page text); callers with a block of its own (an EPUB caption element) omit it.
 */
export function matchCaptionLine(line: string, prevLine?: string): CaptionHead | null {
  if (line.length > CAPTION_LINE_MAX) return null;
  if (prevLine !== undefined && runsOnIntoNextLine(prevLine)) return null;
  for (const re of CAPTION_PATTERNS) {
    const m = re.exec(line);
    if (!m) continue;
    const text = (m[2] ?? "").trim().replace(PUA_LEAD, "");
    if (REFERENCE_TAIL.test(text)) return null;
    if (re === RU_PATTERN && RU_REFERENCE_TEXT.test(text)) return null;
    return { label: m[1] ?? "", text };
  }
  return null;
}

// A block that holds captions only (an EPUB figcaption or heading, and the Markdown heading ebook-convert makes of
// it) is trusted without a separator: "Figure 4.1 Daily ferry loop". In running text an in-text reference would
// match. The label is greedy, so "4.1" stays whole.
const RELAXED_EN = /^(?:Figure|FIGURE|Fig\.)\s?(\d+(?:[-–.]\d+)?[a-z]?)(?:\s*[.:]|\s+[–—-])?(?:\s+|$)(.*)$/u;

/** Match the text of a caption-only block: the form without a separator first, then the patterns. */
export function matchCaptionElement(text: string): CaptionHead | null {
  if (text.length > CAPTION_LINE_MAX) return null;
  const relaxed = RELAXED_EN.exec(text);
  if (relaxed) return { label: relaxed[1] ?? "", text: (relaxed[2] ?? "").trim() };
  return matchCaptionLine(text);
}
