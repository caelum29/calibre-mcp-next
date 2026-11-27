// URL-safe base64 over UTF-8 for the opaque tokens this server issues (Cursors). Pure: Web APIs
// only (TextEncoder, btoa), no node: imports.

/** `text` as unpadded base64url of its UTF-8 bytes. */
export function toBase64Url(text: string): string {
  const binary = Array.from(new TextEncoder().encode(text), (byte) => String.fromCodePoint(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** The text a base64url token holds. Throws for a token that is not base64url of UTF-8. */
export function fromBase64Url(token: string): string {
  const binary = atob(token.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (char) => char.codePointAt(0) ?? 0);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
