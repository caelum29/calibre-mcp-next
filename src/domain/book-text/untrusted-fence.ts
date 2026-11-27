// The Untrusted fence (GLOSSARY): delimiters around Book text in a tool result, marking it as
// data the model must not follow. Each result gets a fresh random nonce in both delimiters;
// Book text cannot know it, and any copy of it in the text is removed, so the text can neither
// close the fence early nor open a second one. Pure: the nonce comes from the NonceSource port.

/** One fence: its delimiters and how to put text between them. Make one per tool result. */
export interface UntrustedFence {
  /** The opening delimiter, `[untrusted <nonce>]`. */
  readonly open: string;
  /** The closing delimiter, `[/untrusted <nonce>]`; the only one in a wrapped text. */
  readonly close: string;
  /**
   * `text` on its own lines between the delimiters. Every copy of the nonce in `text`, in any
   * letter case, becomes `?`, so no delimiter of this fence can appear inside.
   */
  wrap(text: string): string;
}

/**
 * Lower-case hex. Book text cannot forge it at any length (wrap removes its copies); 8 digits keep
 * a chance match with real text, which wrap would turn into `?`, rare (#147). Do not go below 8.
 */
const NONCE = /^[0-9a-f]{8,}$/;

/**
 * The fence for one tool result. Throws for a malformed nonce: that is a bug in the caller, not
 * an expected failure.
 */
export function untrustedFence(nonce: string): UntrustedFence {
  if (!NONCE.test(nonce)) throw new Error(`Untrusted fence nonce must be 8+ lower-case hex digits: ${nonce}`);
  // `?` is not a hex digit, so a replacement can never complete a new copy of the nonce.
  const copies = new RegExp(nonce, "gi");
  const open = `[untrusted ${nonce}]`;
  const close = `[/untrusted ${nonce}]`;
  return {
    open,
    close,
    wrap: (text) => `${open}\n${text.replaceAll(copies, "?")}\n${close}`,
  };
}
