// Channel parity (ADR-0010): some clients show the model only the text, others only
// structuredContent, so every fact in structuredContent must also be in the text. A fact is a
// string or number leaf; booleans and nulls are rendered as words ("[default]", "reachable") that
// differ per tool, so they are left to each tool's own tests.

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
const FENCE = String.raw`\[untrusted ([0-9a-f]{16,})\]\n([\s\S]*?)\n\[\/untrusted \1\]`;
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

/** A whole-token fact; a fenced leaf is matched on its Book text: one text fence may hold many leaves. */
function hasString(text: string, value: string): boolean {
  const wanted = unfence(value)?.inner ?? value;
  return wanted === "" || tokenOffsets(text, wanted).length > 0;
}

/** A number fact appears as that number, not as a digit run inside another one. */
const hasNumber = (text: string, value: number): boolean =>
  new RegExp(String.raw`(?<![\d.])${escape(String(value))}(?![\d])`).test(text);

/** Every string or number leaf of `structured` missing from `text`, as `$.path value` lines. */
export function parityGaps(structured: unknown, text: string, at = "$"): string[] {
  if (typeof structured === "string") {
    return structured === "" || hasString(text, structured) ? [] : [`${at} ${JSON.stringify(structured)}`];
  }
  if (typeof structured === "number") return hasNumber(text, structured) ? [] : [`${at} ${structured}`];
  if (Array.isArray(structured)) return structured.flatMap((item, i) => parityGaps(item, text, `${at}[${i}]`));
  if (typeof structured !== "object" || structured === null) return [];
  return Object.entries(structured).flatMap(([key, value]) => parityGaps(value, text, `${at}.${key}`));
}

/** Every string leaf of `structured`, with its JSON path. */
function stringLeaves(structured: unknown, at = "$"): [string, string][] {
  if (typeof structured === "string") return structured === "" ? [] : [[at, structured]];
  if (Array.isArray(structured)) return structured.flatMap((item, i) => stringLeaves(item, `${at}[${i}]`));
  if (typeof structured !== "object" || structured === null) return [];
  return Object.entries(structured).flatMap(([key, value]) => stringLeaves(value, `${at}.${key}`));
}

/** A result's text and its fenced regions. */
interface FencedText {
  text: string;
  regions: FenceRegion[];
}

const RULE =
  "Book text fenced in the text must carry the same fence in structuredContent (wrap it with the result's UntrustedFence, as calibre_read_book does)";

/** One leaf's gap: fenced but not shown inside that fence, or bare where the text shows it only fenced. */
function leafFenceGap(path: string, value: string, { text, regions }: FencedText): string[] {
  const within = (i: number, nonce?: string): boolean =>
    regions.some((r) => (nonce === undefined || r.nonce === nonce) && r.start <= i && i < r.end);
  const fence = unfence(value);
  if (fence !== null) {
    if (fence.inner === "" || tokenOffsets(text, fence.inner).some((i) => within(i, fence.nonce))) return [];
    return [`${path}: fenced with nonce ${fence.nonce}, but the text does not show it inside that fence`];
  }
  const offsets = tokenOffsets(text, value);
  if (offsets.length === 0 || !offsets.every((i) => within(i))) return [];
  return [`${path} ${JSON.stringify(value)}: ${RULE}`];
}

/**
 * Every string leaf of `structured` that `text` shows only inside an Untrusted fence but that is
 * not wrapped with it, and every fenced leaf the text does not show inside the same fence. A client
 * that shows the model only structuredContent must not hand it bare Book text (#99).
 */
export function fenceGaps(structured: unknown, text: string): string[] {
  const fenced = { text, regions: fenceRegions(text) };
  return stringLeaves(structured).flatMap(([path, value]) => leafFenceGap(path, value, fenced));
}
