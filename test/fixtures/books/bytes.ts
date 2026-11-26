// Byte-level breakers for any fixture file: they damage the finished bytes, not the structure,
// the way a bad download or a failing disk does.

/** The first `keep` bytes only: a file cut short, trailer and central directory lost. */
export const truncate = (bytes: Buffer, keep: number): Buffer => bytes.subarray(0, keep);

/** Half of the file. */
export const truncateHalf = (bytes: Buffer): Buffer => truncate(bytes, Math.floor(bytes.length / 2));

/** A PDF whose `startxref` offset points at the wrong place (readers rebuild the table). */
export function wrongStartxref(pdf: Buffer): Buffer {
  const text = pdf.toString("latin1");
  const at = text.lastIndexOf("startxref");
  if (at < 0) {
    throw new Error("fixture bug: no startxref in the PDF");
  }
  const bent = text.replace(/startxref\s+\d+/, (m) => m.replace(/\d+$/, "7"));
  return Buffer.from(bent, "latin1");
}

/** Junk before the `%PDF-` header, as a mail gateway or a bad concatenation leaves it. */
export const junkBeforeHeader = (pdf: Buffer): Buffer =>
  Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: application/pdf\r\n\r\n"), pdf]);
