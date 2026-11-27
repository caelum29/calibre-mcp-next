// The NonceSource adapter (#19, #147): a fresh 32-bit nonce per call, in the form the Untrusted fence takes.
import { describe, expect, it } from "vitest";
import { createCryptoNonceSource } from "../../../src/adapters/runtime/crypto-nonce.js";

describe("createCryptoNonceSource", () => {
  it("gives 8 lower-case hex digits, different on every call", () => {
    const source = createCryptoNonceSource();
    const nonces = Array.from({ length: 100 }, () => source.nonce());
    for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{8}$/);
    expect(new Set(nonces).size).toBe(100);
  });
});
