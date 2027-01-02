// Which converter made a raw text (ADR-0004): the normaliser picks its rule sets by it, and the
// Book text cache keeps it, so a label it does not know is a miss rather than a wrong rule set.

/** Every label a TextExtractor gives its raw text. */
export const CONVERTER_LABELS = ["pdftotext", "ebook-convert", "ebook-convert:plain", "raw"] as const;

/** The converter that made a raw text: `raw` is a TXT this server decoded itself. */
export type ConverterLabel = (typeof CONVERTER_LABELS)[number];

const KNOWN: ReadonlySet<unknown> = new Set(CONVERTER_LABELS);

/** Whether a stored value is a label this version knows. */
export const isConverterLabel = (value: unknown): value is ConverterLabel => KNOWN.has(value);

/** Whether Calibre's ebook-convert made the text, as Markdown or plain. */
export const isMadeByEbookConvert = (label: ConverterLabel | undefined): boolean =>
  label === "ebook-convert" || label === "ebook-convert:plain";

/** Whether the converter's text has a `\f` after each page; only pdftotext writes them. */
export const keepsPageBreaks = (converter: ConverterLabel): boolean => converter === "pdftotext";

/**
 * The converter binary's version as a Book text records it, a record only: `unknown` when none was
 * read for this text, and none for a `raw` text, which no binary made.
 */
export function recordedConverterVersion(converter: ConverterLabel, reported: string | undefined): string | undefined {
  return converter === "raw" ? undefined : (reported ?? "unknown");
}
