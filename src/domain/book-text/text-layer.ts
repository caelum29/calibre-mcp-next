// Whether a converter's raw output is a text layer worth reading, or a scan's leftovers (#307).
// Pure policy: the Book text use-case and the ISBN eval ask it before they use the text.

/** True when the raw text of `format` holds text to read; false gives `no_text_layer`. */
export function hasTextLayer(format: string, text: string): boolean {
  throw new Error(`not implemented: hasTextLayer(${format}, ${text.length})`);
}
