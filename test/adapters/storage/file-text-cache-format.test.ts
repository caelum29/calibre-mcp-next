// A cache file this version did not write is a miss, never a wrong Book text: one from an older
// stored-shape version, one with a converter label this version does not know, or one whose fields
// have the wrong types.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { TextCacheKey } from "../../../src/app/ports/storage.js";
import { SOME_IDENTITY } from "../../fakes/text-identity.js";

const root = mkdtempSync(join(tmpdir(), "text-cache-format-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const key: TextCacheKey = { libraryId: "Shelf", bookId: 5, format: "epub", lastModified: "2026-11-01T00:00:00+00:00" };
const stored = {
  v: 4,
  format: "epub",
  converter: "ebook-convert",
  text: "Chapter one.",
  offsetMap: "m1:",
  outlineSources: {},
  ...SOME_IDENTITY,
};

describe("file TextCache entries", () => {
  it.each([
    ["another version", { ...stored, v: 1 }],
    ["a converter label this version does not know", { ...stored, converter: "pymupdf" }],
    ["a converter label that is not a string", { ...stored, converter: 1 }],
    ["a Format that is not a string", { ...stored, format: 7 }],
    ["a text that is not a string", { ...stored, text: 42 }],
    ["an Offset map it cannot decode", { ...stored, offsetMap: "m9:1,2" }],
    ["no Outline sources field", { ...stored, outlineSources: undefined }],
    ["Outline sources that are not an object", { ...stored, outlineSources: [] }],
    ["a PDF outline that is not a list", { ...stored, outlineSources: { pdfOutline: "Chapter 1" } }],
    ["an EPUB table of contents without anchors", { ...stored, outlineSources: { epubToc: { entries: [] } } }],
    ["an EPUB table of contents without entries", { ...stored, outlineSources: { epubToc: { anchors: [] } } }],
    ["an EPUB table of contents that is a list", { ...stored, outlineSources: { epubToc: [] } }],
    ["another Text rules version", { ...stored, textRulesVersion: 0 }],
    ["no Text rules version", { ...stored, textRulesVersion: undefined }],
    ["a Text fingerprint that is not a string", { ...stored, textFingerprint: 7 }],
    ["a converter version that is not a string", { ...stored, converterVersion: 9 }],
    ["not an object", [stored]],
  ])("misses an entry with %s", async (_label, content) => {
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key, {
      format: "epub",
      converter: "ebook-convert",
      text: "Chapter one.",
      offsetMap: { edits: [] },
      outlineSources: {},
      ...SOME_IDENTITY,
    });
    const [file = ""] = readdirSync(join(root, "text-cache"));
    writeFileSync(join(root, "text-cache", file), JSON.stringify(content));
    expect(await cache.get(key)).toBeUndefined();
  });
});
