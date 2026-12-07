// The checksum inside the Cursors this server issues: not a secret (Cursors are unsigned by
// choice), only a check that nobody edited or hand-made a token. Pure.

/** FNV-1a over the code points of `text`, in hex. */
export function fnv1a(text: string): string {
  let hash = 0x81_1c_9d_c5;
  for (const char of text) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(16);
}
