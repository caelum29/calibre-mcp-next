// A cache file this version did not write is a miss, never a wrong Book text: one from an older
// stored-shape version, one with a converter label this version does not know, or one whose fields
// have the wrong types.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { TextCacheKey } from "../../../src/app/ports/storage.js";
import { FIGURE_RULES_VERSION } from "../../../src/domain/figures/book-figures.js";
import { SOME_IDENTITY, SOME_STAMP } from "../../fakes/text-identity.js";

const root = mkdtempSync(join(tmpdir(), "text-cache-format-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const key: TextCacheKey = { libraryId: "Shelf", bookId: 5, format: "epub", madeFrom: SOME_STAMP };
const stored = {
  v: 6,
  format: "epub",
  converter: "ebook-convert",
  text: "Chapter one.",
  offsetMap: "m1:",
  outlineSources: {},
  ...SOME_IDENTITY,
};

/** What the cache gives for `key` when its file holds `content`. */
async function readBack(content: unknown) {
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
  return cache.get(key);
}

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
    expect(await readBack(content)).toBeUndefined();
  });

  // without it a new version would make every test above pass for the wrong reason
  it("gives back the entry those tests damage", async () => {
    expect(await readBack(stored)).toMatchObject({ text: "Chapter one.", converter: "ebook-convert" });
  });

  const figures = { rulesVersion: FIGURE_RULES_VERSION, figures: [], uncaptioned: 2 };
  it.each([
    ["is no object", []],
    ["has no list of Figures", { ...figures, figures: "none" }],
    ["does not count the uncaptioned images", { ...figures, uncaptioned: undefined }],
  ])("gives back the text without an inventory that %s", async (_label, damaged) => {
    const entry = await readBack({ ...stored, figures: damaged });
    expect([entry?.text, entry?.figures]).toEqual(["Chapter one.", undefined]);
  });
});
