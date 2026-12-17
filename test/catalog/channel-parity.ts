// Channel parity (ADR-0010): some clients show the model only the text, others only
// structuredContent, so every fact in structuredContent must also be in the text. A fact is a
// string or number leaf; booleans and nulls are rendered as words ("[default]", "reachable") that
// differ per tool, so they are left to each tool's own tests. A fenced leaf may hold several
// Book-text values, one per line (#147): each line must sit inside a text fence with its nonce.

/** Values longer than this are compared on a prefix: a renderer may shorten long free text. */
const PREFIX = 60;

const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Where a string fact appears as a whole token ("Work" is not satisfied by "Workshop"). */
function tokenOffsets(text: string, value: string): number[] {
  const wanted = value.slice(0, PREFIX);
  const end = wanted.length < value.length ? "" : String.raw`(?![\w])`;
  const pattern = new RegExp(String.raw`(?<![\w])${escape(wanted)}${end}`, "g");
  return [...text.matchAll(pattern)].map((m) => m.index);
}

/** The delimiters UntrustedFence.wrap puts around Book text; group 1 is the nonce. */
const FENCE = String.raw`\[untrusted ([0-9a-f]{8,})\]\n([\s\S]*?)\n\[\/untrusted \1\]`;
const FENCED_LEAF = new RegExp(`^${FENCE}$`);

/** A fenced leaf's nonce and Book text; null for a bare leaf. */
function unfence(value: string): { nonce: string; inner: string } | null {
  const [, nonce, inner] = FENCED_LEAF.exec(value) ?? [];
  return nonce === undefined || inner === undefined ? null : { nonce, inner };
}

/** One fenced region of the text: its nonce and where its Book text starts and ends. */
interface FenceRegion {
  nonce: string;
  start: number;
  end: number;
}

function fenceRegions(text: string): FenceRegion[] {
  return [...text.matchAll(new RegExp(FENCE, "g"))].flatMap((m) => {
    const [whole, nonce] = m;
    return nonce === undefined
      ? []
      : [{ nonce, start: m.index + `[untrusted ${nonce}]`.length, end: m.index + whole.length }];
  });
}

/** A result's text and its fenced regions. */
interface FencedText {
  text: string;
  regions: FenceRegion[];
}

const fencedText = (text: string): FencedText => ({ text, regions: fenceRegions(text) });

/** One line of a fenced leaf's Book text, by its index: line i of the Outline's titles is section i. */
interface LeafLine {
  index: number;
  line: string;
}

/**
 * The lines of a fenced leaf's Book text that the text does not show inside a fence with the same
 * nonce. One text fence may hold many leaves, and one leaf many lines.
 */
function linesOutsideFence(fence: { nonce: string; inner: string }, { text, regions }: FencedText): LeafLine[] {
  const within = (i: number): boolean => regions.some((r) => r.nonce === fence.nonce && r.start <= i && i < r.end);
  return fence.inner
    .split("\n")
    .flatMap((line, index) => (line === "" || tokenOffsets(text, line).some(within) ? [] : [{ index, line }]));
}

/** How a fenced leaf's gaps are named: `whole` for a one-line leaf, `path` and the line for a longer one. */
interface LeafNames {
  path: string;
  whole: string;
}

/** The gaps of a fenced leaf, one per line the text does not show inside its fence. */
function fencedGaps(fence: { nonce: string; inner: string }, fenced: FencedText, { path, whole }: LeafNames): string[] {
  const multiLine = fence.inner.includes("\n");
  return linesOutsideFence(fence, fenced).map(({ index, line }) =>
    multiLine ? `${path} line ${index} ${JSON.stringify(line)}` : whole,
  );
}

/** A string fact's gaps: a bare one is a whole token of the text, a fenced one sits in its fence. */
function stringGaps(at: string, value: string, fenced: FencedText): string[] {
  const fence = unfence(value);
  if (fence !== null) return fencedGaps(fence, fenced, { path: at, whole: `${at} ${JSON.stringify(value)}` });
  return value === "" || tokenOffsets(fenced.text, value).length > 0 ? [] : [`${at} ${JSON.stringify(value)}`];
}

/** A number fact appears as that number, not as a digit run inside another one. */
const hasNumber = (text: string, value: number): boolean =>
  new RegExp(String.raw`(?<![\d.])${escape(String(value))}(?![\d])`).test(text);

/** Every string or number leaf of `structured` missing from `text`, as `$.path value` lines. */
export function parityGaps(structured: unknown, text: string): string[] {
  return leafGaps(structured, fencedText(text), "$");
}

/**
 * Facts a tool's text leaves out on purpose, by tool, as the gap parityGaps names, each with its
 * reason. One is added only with Artem's decision on the PR that needs it, since it narrows ADR-0010.
 */
const PARITY_EXCEPTIONS = new Map<string, ReadonlyMap<string, string>>([
  // #391: a page by title, Calibre's default order, names no order in its text, as before the echo.
  ["calibre_find_books", new Map([['$.sort "title"', "the text names every Sort but title, the default"]])],
]);

/** parityGaps without those `tool` leaves on purpose (PARITY_EXCEPTIONS). */
export function toolParityGaps(tool: string, structured: unknown, text: string): string[] {
  const excepted = PARITY_EXCEPTIONS.get(tool);
  return parityGaps(structured, text).filter((gap) => excepted?.has(gap) !== true);
}

function leafGaps(structured: unknown, fenced: FencedText, at: string): string[] {
  if (typeof structured === "string") return stringGaps(at, structured, fenced);
  if (typeof structured === "number") return hasNumber(fenced.text, structured) ? [] : [`${at} ${structured}`];
  if (Array.isArray(structured)) return structured.flatMap((item, i) => leafGaps(item, fenced, `${at}[${i}]`));
  if (typeof structured !== "object" || structured === null) return [];
  return Object.entries(structured).flatMap(([key, value]) => leafGaps(value, fenced, `${at}.${key}`));
}

/** Every string leaf of `structured`, with its JSON path. */
function stringLeaves(structured: unknown, at = "$"): [string, string][] {
  if (typeof structured === "string") return structured === "" ? [] : [[at, structured]];
  if (Array.isArray(structured)) return structured.flatMap((item, i) => stringLeaves(item, `${at}[${i}]`));
  if (typeof structured !== "object" || structured === null) return [];
  return Object.entries(structured).flatMap(([key, value]) => stringLeaves(value, `${at}.${key}`));
}

const RULE =
  "Book text fenced in the text must carry the same fence in structuredContent (wrap it with the result's UntrustedFence, as calibre_read_book does)";

/** One leaf's gap: fenced but not shown inside that fence, or bare where the text shows it only fenced. */
function leafFenceGap(path: string, value: string, fenced: FencedText): string[] {
  const fence = unfence(value);
  if (fence !== null) {
    const where = fencedGaps(fence, fenced, { path, whole: path });
    return where.map(
      (gap) => `${gap}: fenced with nonce ${fence.nonce}, but the text does not show it inside that fence`,
    );
  }
  const offsets = tokenOffsets(fenced.text, value);
  if (offsets.length === 0 || !offsets.every((i) => fenced.regions.some((r) => r.start <= i && i < r.end))) return [];
  return [`${path} ${JSON.stringify(value)}: ${RULE}`];
}

/**
 * Every string leaf of `structured` that `text` shows only inside an Untrusted fence but that is
 * not wrapped with it, and every fenced leaf the text does not show inside the same fence. A client
 * that shows the model only structuredContent must not hand it bare Book text (#99).
 */
export function fenceGaps(structured: unknown, text: string): string[] {
  const fenced = fencedText(text);
  return stringLeaves(structured).flatMap(([path, value]) => leafFenceGap(path, value, fenced));
}

/** The heading in ADR-0010 whose table lists the lines only the text carries. */
const TEXT_ONLY_HEADING = "## Lines only the text carries";

/**
 * The lines ADR-0010's table lets a tool's text carry and its structuredContent not, by tool (#678).
 * A row is `| \`tool\` | \`line\` | when |`. Empty when the document has no such table.
 */
export function listedTextOnlyLines(document: string): Map<string, string[]> {
  const listed = new Map<string, string[]>();
  const section = document.split(`\n${TEXT_ONLY_HEADING}\n`)[1]?.split("\n## ")[0] ?? "";
  for (const [, tool = "", line = ""] of section.matchAll(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/gm)) {
    listed.set(tool, [...(listed.get(tool) ?? []), line]);
  }
  return listed;
}

/**
 * The lines of `text` that hold no string fact of `structured`: what only a text-reading client sees.
 * Meant for a result whose every other line names a fact (a title, the Library ID, a Cursor).
 */
export function textOnlyLines(structured: unknown, text: string): string[] {
  const facts = stringLeaves(structured);
  return text
    .split("\n")
    .filter((line) => line !== "" && !facts.some(([, value]) => tokenOffsets(line, value).length > 0));
}
