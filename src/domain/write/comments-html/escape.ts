// Escaping for the Comments sanitiser (ADR-0049): text and attribute values are written escaped, so
// nothing the input holds reaches the output as markup. A well-formed character reference stays as
// it is, which keeps `&amp;` from turning into `&amp;amp;` and the sanitiser idempotent.

/** A well-formed character reference, or one character markup gives meaning to. */
const SPECIAL = /&(?:[A-Za-z][A-Za-z\d]{0,31}|#\d{1,7}|#[Xx][\dA-Fa-f]{1,6});|[&<>"']/g;

const ENTITY_OF = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
  ["'", "&#39;"],
]);

/** `text` with `<`, `>`, both quotes and every `&` that starts no character reference escaped. */
export const escapeText = (text: string): string =>
  // a reference is longer than one character, so the map leaves it as it is
  text.replaceAll(SPECIAL, (match) => ENTITY_OF.get(match) ?? match);

/** An attribute value already decoded, escaped whole for a `"…"` attribute: every `&` included. */
export const escapeAttribute = (value: string): string =>
  value.replaceAll(/[&<>"']/g, (char) => ENTITY_OF.get(char) ?? char);

/** The few named references a link's scheme may hide behind, beside the numeric ones. */
const NAMED = new Map([
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&apos;", "'"],
  ["&colon;", ":"],
  ["&Tab;", "\t"],
  ["&NewLine;", "\n"],
  ["&nbsp;", String.fromCodePoint(0xa0)],
]);

const REFERENCE = /&(?:#\d{1,8}|#[Xx][\dA-Fa-f]{1,7}|[A-Za-z][A-Za-z\d]{0,31});?/g;

/** The character a numeric reference names, or undefined when it names none. */
function codePoint(code: number): string | undefined {
  const isSurrogate = code >= 0xd8_00 && code <= 0xdf_ff;
  return code > 0 && code <= 0x10_ff_ff && !isSurrogate ? String.fromCodePoint(code) : undefined;
}

/** One reference as a browser reads it, or as written when it names no character this decodes. */
function decoded(reference: string): string {
  if (!reference.startsWith("&#")) return NAMED.get(reference) ?? reference;
  // parseInt stops at a closing `;`
  const digits = reference.slice(2);
  const hex = digits.startsWith("x") || digits.startsWith("X");
  return codePoint(hex ? Number.parseInt(digits.slice(1), 16) : Number.parseInt(digits, 10)) ?? reference;
}

/**
 * An attribute value with its numeric references and a few named ones decoded, as a browser reads
 * it; any other reference stays as written. One pass: `&amp;lt;` decodes to `&lt;`, never to `<`.
 */
export const decodeReferences = (value: string): string => value.replaceAll(REFERENCE, decoded);
