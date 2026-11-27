// The NonceSource port over node:crypto: 128 random bits per nonce, so Book text cannot guess the
// Untrusted fence of the result it appears in.
import { randomBytes } from "node:crypto";
import type { NonceSource } from "../../app/ports/runtime.js";

/** A {@link NonceSource} of 32 lower-case hex digits from the OS random source. */
export function createCryptoNonceSource(): NonceSource {
  return { nonce: () => randomBytes(16).toString("hex") };
}
