// An in-memory Signer for domain and use-case tests: deterministic, keyed, and refusing any
// signature it did not make. Not a MAC: the real HMAC adapter is tested on its own (#34).
import type { Signer } from "../../src/app/ports/runtime.js";
import { fnv1a } from "../../src/domain/kernel/checksum.js";

export class FakeSigner implements Signer {
  readonly #key: string;

  /** Two FakeSigners with the same key verify each other's signatures, as two processes on one Data directory do. */
  constructor(key = "test-key") {
    this.#key = key;
  }

  sign(payload: string): string {
    return `fake${fnv1a(`${this.#key}:${payload}`)}`;
  }

  verify(payload: string, signature: string): boolean {
    return this.sign(payload) === signature;
  }
}
