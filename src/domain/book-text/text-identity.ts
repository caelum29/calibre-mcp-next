// A Book text's identity (ADR-0070): its Text fingerprint says whether two texts are the same, and
// the Text rules version whether this server would still make the same text of the same file.

import { sha256Hex } from "../kernel/sha256.js";

/**
 * The Text rules version. Raise it when one of these four changes: the normalisation rules, the rule
 * sets chosen per converter (`ruleSetsFor`), the converters' command-line options, or how the bytes
 * of a TXT are decoded. Each moves offsets, and a cached text of another version is converted again.
 * The Format preference order and the text-layer check decide which text is taken, not how it comes
 * out, so they are no cause.
 */
export const TEXT_RULES_VERSION = 1;

/** The Text fingerprint of a normalised Book text: the SHA-256 of its UTF-8 bytes. */
export function textFingerprint(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}
