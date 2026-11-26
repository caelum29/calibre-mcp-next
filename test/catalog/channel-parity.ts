// Channel parity (ADR-0010): some clients show the model only the text, others only
// structuredContent, so every fact in structuredContent must also be in the text. A fact is a
// string or number leaf; booleans and nulls are rendered as words ("[default]", "reachable") that
// differ per tool, so they are left to each tool's own tests. Book text the text shows inside the
// Untrusted fence must carry that fence in structuredContent too: a client that shows the model
// only structuredContent must not hand it bare Book text (#99).

/** Values longer than this are compared on a prefix: a renderer may shorten long free text. */
const PREFIX = 60;

const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** Where a string fact appears as a whole token ("Work" is not satisfied by "Workshop"). */
function stringAt(text: string, value: string): number[] {
  const wanted = value.slice(0, PREFIX);
  const end = wanted.length < value.length ? "" : String.raw`(?![\w])`;
  const pattern = new RegExp(String.raw`(?<![\w])${escape(wanted)}${end}`, "g");
  return [...text.matchAll(pattern)].map((m) => m.index);
}

/** A leaf wrapped as UntrustedFence.wrap does it: the nonce and the Book text between the delimiters. */
const FENCED = /^\[untrusted ([0-9a-f]{16,})\]\n([\s\S]*)\n\[\/untrusted \1\]$/;

/** A fenced leaf's nonce and inner text; null for a bare leaf. */
function unfence(value: string): { nonce: string; inner: string } | null {
  const match = FENCED.exec(value);
  return match?.[1] === undefined || match[2] === undefined ? null : { nonce: match[1], inner: match[2] };
}

/** One fenced region of the text: its nonce and where its Book text starts and ends. */
interface FenceRegion {
  nonce: string;
  start: number;
  end: number;
}

function fenceRegions(text: string): FenceRegion[] {
  const regions = text.matchAll(/\[untrusted ([0-9a-f]{16,})\]\n[\s\S]*?\n\[\/untrusted \1\]/g);
  return [...regions].map((m) => {
    const nonce = m[1] ?? "";
    return { nonce, start: m.index + `[untrusted ${nonce}]`.length, end: m.index + m[0].length };
  });
}

/** A fenced leaf is matched on its Book text: one fence in the text may hold many leaves. */
const hasString = (text: string, value: string): boolean => stringAt(text, unfence(value)?.inner ?? value).length > 0;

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

/** The gap of one leaf: fenced with a nonce the text lacks, or bare where the text shows it only fenced. */
function fenceGap(path: string, value: string, { text, regions }: FencedText): string[] {
  const fence = unfence(value);
  if (fence !== null) {
    return regions.some((r) => r.nonce === fence.nonce)
      ? []
      : [`${path}: fenced with nonce ${fence.nonce}, but the text has no fence with it`];
  }
  const at = stringAt(text, value);
  const inside = (i: number): boolean => regions.some((r) => r.start <= i && i < r.end);
  if (at.length === 0 || !at.every(inside)) return [];
  return [
    `${path} ${JSON.stringify(value)}: Book text fenced in the text must carry the same fence in structuredContent (wrap it with the result's UntrustedFence, as calibre_read_book does)`,
  ];
}

/**
 * Every string leaf of `structured` that `text` shows only inside an Untrusted fence but that is
 * not wrapped with it, and every leaf wrapped with a fence the text does not have.
 */
export function fenceGaps(structured: unknown, text: string): string[] {
  const fenced = { text, regions: fenceRegions(text) };
  return stringLeaves(structured).flatMap(([path, value]) => fenceGap(path, value, fenced));
}
