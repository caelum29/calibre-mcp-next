// The identity fields of a Book text (#914) for tests that are about something else.
import { expect } from "vitest";
import type { ConverterLabel } from "../../src/domain/book-text/converter-label.js";
import type { MadeFrom } from "../../src/domain/book-text/format-stamp.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";

/** What a hand-made cache entry carries when its identity does not matter. */
export const SOME_IDENTITY = { textFingerprint: "0".repeat(64), textRulesVersion: TEXT_RULES_VERSION };

/** A Format stamp for a hand-made Book or cache key. */
export const SOME_STAMP = { kind: "format_stamp", size: 1234, mtime: "2026-11-01T09:00:00.123456+00:00" } as const;

/** A Book's Formats, each with {@link SOME_STAMP}: `aBook(stamped("PDF"))`. */
export const stamped = (...formats: string[]) => {
  const { size, mtime } = SOME_STAMP;
  return { formats, formatSizes: formats.map((format) => ({ format, size, mtime })) };
};

/** What the text of a Format without a stamp is made from: its Book's `last_modified`. */
export const fromLastModified = (lastModified: string): MadeFrom => ({ kind: "last_modified", lastModified });

/**
 * What a BookTextSource adds to a text the FakeTextExtractor converted: it names no version, which
 * the Book text records as `unknown`.
 */
export const madeFrom = (converter: ConverterLabel, from: unknown = expect.anything()) => ({
  textFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
  textRulesVersion: TEXT_RULES_VERSION,
  converter,
  converterVersion: "unknown",
  madeFrom: from,
});
