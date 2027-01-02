// A Book text's identity (ADR-0070): its Text fingerprint says whether two texts are the same, and
// the Text rules version whether this server would still make the same text of the same file.

import { sha256Hex } from "../kernel/sha256.js";
import type { ConverterLabel } from "./converter-label.js";

/** Which text a Book text is and how it was made. */
export interface TextIdentity {
  /** SHA-256 of the text: the same fingerprint is the same text, so the same offsets. */
  textFingerprint: string;
  /** The rules the text was made under: another one means the server would make another text. */
  textRulesVersion: number;
  converter: ConverterLabel;
  /**
   * The binary's version, a record only: `unknown` when it gave none or did not answer while the
   * conversion's call waited, undefined for a `raw` text.
   */
  converterVersion?: string | undefined;
}

/**
 * The Text rules version. Raise it when one of these four changes: the normalisation rules, the rule
 * sets chosen per converter (`ruleSetsFor`), the converters' command-line options, or how the bytes
 * of a TXT are decoded. Each moves offsets, and a cached text of another version is converted again.
 * The Format preference order and the text-layer check decide which text is taken, not how it comes
 * out, so they are no cause.
 */
export const TEXT_RULES_VERSION = 2;

/** The Text fingerprint of a normalised Book text: the SHA-256 of its UTF-8 bytes. */
export function textFingerprint(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}
