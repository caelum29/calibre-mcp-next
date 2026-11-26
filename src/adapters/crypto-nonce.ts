// The NonceSource port over node:crypto. Stub for the failing test of #19.
import type { NonceSource } from "../app/ports.js";

export function createCryptoNonceSource(): NonceSource {
  return { nonce: () => "" };
}
