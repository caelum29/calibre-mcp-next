// An in-memory BookTextSource for Read use-case tests (#21): Book texts per Library, Book and
// Format, with no download or conversion, each with the Outline sources its file would carry. A
// test can change a text (as a re-conversion would) or make the next call fail.
import { createHash } from "node:crypto";
import type { BookText, BookTextError, BookTextRequest, BookTextSource } from "../../src/app/ports/book-text.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import type { OutlineSources } from "../../src/domain/outline/outline-sources.js";
import { SOME_STAMP } from "./text-identity.js";

/** A Format's text alone (no Outline sources), or with the Outline sources its file carries. */
export type FakeText = string | { text: string; outlineSources: OutlineSources };

/** Texts per `"<libraryId>/<bookId>"`, then per lower-case Format, in preference order. */
export type FakeTexts = Record<string, Record<string, FakeText>>;

export class FakeBookTextSource implements BookTextSource {
  readonly #texts: Map<string, Record<string, FakeText>>;
  #failure: BookTextError | undefined;
  /** Every request, in order. */
  readonly requests: BookTextRequest[] = [];

  constructor(texts: FakeTexts = {}) {
    this.#texts = new Map(Object.entries(texts));
  }

  /** Replace one Format's text, as re-converting the Book would. */
  setText({ libraryId, bookId, format }: { libraryId: string; bookId: number; format: string }, text: string): void {
    const formats = this.#texts.get(`${libraryId}/${bookId}`) ?? {};
    this.#texts.set(`${libraryId}/${bookId}`, { ...formats, [format]: text });
  }

  /** Make every call fail with this error. */
  failWith(error: BookTextError): void {
    this.#failure = error;
  }

  bookText(request: BookTextRequest): Promise<Result<BookText, BookTextError>> {
    this.requests.push({ ...request });
    if (this.#failure) return Promise.resolve(err(this.#failure));
    const { libraryId, bookId } = request;
    const formats = this.#texts.get(`${libraryId}/${bookId}`);
    if (!formats) return Promise.resolve(err({ code: "book_not_found", id: String(bookId), libraryId }));
    const wanted = request.format?.toLowerCase();
    // As BookTextSource does: a Format asked for is that one or a refusal; none or a blank one, the first.
    const asked = wanted?.trim() ? wanted : undefined;
    if (asked !== undefined && !(asked in formats)) {
      const has = Object.keys(formats).map((f) => f.toUpperCase());
      return Promise.resolve(err({ code: "format_not_found", bookId, format: request.format ?? "", formats: has }));
    }
    const format = asked ?? Object.keys(formats)[0];
    const found = format === undefined ? undefined : formats[format];
    if (format === undefined || found === undefined) {
      return Promise.resolve(err({ code: "no_extractable_format", retryable: false, formats: [] }));
    }
    const { text, outlineSources } = typeof found === "string" ? { text: found, outlineSources: {} } : found;
    return Promise.resolve(
      ok({
        format,
        text,
        outlineSources: structuredClone(outlineSources),
        textFingerprint: createHash("sha256").update(text).digest("hex"),
        textRulesVersion: TEXT_RULES_VERSION,
        converter: "ebook-convert",
        madeFrom: SOME_STAMP,
      }),
    );
  }
}
