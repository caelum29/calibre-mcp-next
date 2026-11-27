// In-memory TextExtractor for use-case tests (ADR-0014): by default it "converts" a Format by
// reading its bytes as UTF-8, so a test writes the converter's raw output straight into the file a
// FakeContentServer serves. A test that needs a failure gives its own answer per Format.
import type { FormatFile, RawText, TextExtractor } from "../../src/app/ports/converters.js";
import type { ExtractionError } from "../../src/domain/book-text/extraction-error.js";
import { ok, type Result } from "../../src/domain/kernel/result.js";

type Answer = (file: FormatFile) => Result<RawText, ExtractionError>;

/** The bytes as UTF-8, labelled with the converter the real adapter would run for the Format. */
const decode: Answer = (file) =>
  ok({
    text: new TextDecoder().decode(file.bytes),
    converter: file.format === "pdf" ? "pdftotext" : "ebook-convert",
  });

export class FakeTextExtractor implements TextExtractor {
  /** Every `extract` call, in order. */
  readonly calls: FormatFile[] = [];
  readonly #answer: Answer;

  constructor(answer: Answer = decode) {
    this.#answer = answer;
  }

  extract(file: FormatFile) {
    this.calls.push(file);
    return Promise.resolve(this.#answer(file));
  }
}
