// The Untrusted fence (GLOSSARY): delimiters around Book text in a tool result. Stub for the
// failing test of #19.

/** One fence: its delimiters and how to put text between them. */
export interface UntrustedFence {
  readonly open: string;
  readonly close: string;
  wrap(text: string): string;
}

export function untrustedFence(_nonce: string): UntrustedFence {
  throw new Error("not implemented");
}
