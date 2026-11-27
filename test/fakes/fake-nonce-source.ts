// A NonceSource that counts: nonce n is n in 32 hex digits, so a test can name the fence it expects.
import type { NonceSource } from "../../src/app/ports/runtime.js";

export class FakeNonceSource implements NonceSource {
  #next = 1;

  nonce(): string {
    const n = this.#next;
    this.#next += 1;
    return n.toString(16).padStart(32, "0");
  }
}

/** The nonce FakeNonceSource gives on its `n`th call, from 1. */
export const fakeNonce = (n: number): string => n.toString(16).padStart(32, "0");
