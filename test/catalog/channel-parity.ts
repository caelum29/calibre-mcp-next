// Channel parity (ADR-0010): some clients show the model only the text, others only
// structuredContent, so every fact in structuredContent must also be in the text. A fact is a
// string or number leaf; booleans and nulls are rendered as words ("[default]", "reachable") that
// differ per tool, so they are left to each tool's own tests.

/** Values longer than this are compared on a prefix: a renderer may shorten long free text. */
const PREFIX = 60;

const escape = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** A string fact appears as a whole token ("Work" is not satisfied by "Workshop"). */
function hasString(text: string, value: string): boolean {
  const wanted = value.slice(0, PREFIX);
  const end = wanted.length < value.length ? "" : String.raw`(?![\w])`;
  return new RegExp(String.raw`(?<![\w])${escape(wanted)}${end}`).test(text);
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
