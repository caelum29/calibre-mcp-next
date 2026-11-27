// The NonceSource port over node:crypto: 32 random bits per nonce (#147). Book text cannot forge
// the fence at any length, since wrap removes every copy of the nonce; the length only keeps a
// chance match with real Book text (hex dumps, hashes) rare, about 2e-4 for a whole 1M-character Book.
import { randomBytes } from "node:crypto";
import type { NonceSource } from "../../app/ports/runtime.js";

/** A {@link NonceSource} of 8 lower-case hex digits from the OS random source. */
export function createCryptoNonceSource(): NonceSource {
  return { nonce: () => randomBytes(4).toString("hex") };
}
