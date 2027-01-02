// The identity fields of a Book text (#914) for tests that are about something else.
import { expect } from "vitest";
import type { ConverterLabel } from "../../src/domain/book-text/converter-label.js";
import { TEXT_RULES_VERSION } from "../../src/domain/book-text/text-identity.js";

/** What a hand-made cache entry carries when its identity does not matter. */
export const SOME_IDENTITY = { textFingerprint: "0".repeat(64), textRulesVersion: TEXT_RULES_VERSION };

/**
 * What a BookTextSource adds to a text the FakeTextExtractor converted: it names no version, which
 * the Book text records as `unknown`.
 */
export const madeFrom = (converter: ConverterLabel, lastModified: unknown = expect.any(String)) => ({
  textFingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
  textRulesVersion: TEXT_RULES_VERSION,
  converter,
  converterVersion: "unknown",
  lastModified,
});
