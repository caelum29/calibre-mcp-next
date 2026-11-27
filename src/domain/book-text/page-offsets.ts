// Page ↔ character-offset mapping over PDF Book text: pdftotext separates pages with `\f`.

/** Start offset of each 1-based page (index p-1), from the text's `\f` page breaks. */
export function scanPageStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\f") starts.push(i + 1);
  }
  return starts;
}
