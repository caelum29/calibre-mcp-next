// A cache file this version did not write is a miss, never a wrong Book text: one from an older
// stored-shape version, or one whose fields have the wrong types.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { TextCacheKey } from "../../../src/app/ports/storage.js";

const root = mkdtempSync(join(tmpdir(), "text-cache-format-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const key: TextCacheKey = { libraryId: "Shelf", bookId: 5, format: "epub", lastModified: "2026-11-01T00:00:00+00:00" };
const stored = { v: 1, format: "epub", converter: "ebook-convert", text: "Chapter one.", offsetMap: "m1:" };

describe("file TextCache entries", () => {
  it.each([
    ["another version", { ...stored, v: 0 }],
    ["a text that is not a string", { ...stored, text: 42 }],
    ["an Offset map it cannot decode", { ...stored, offsetMap: "m9:1,2" }],
    ["not an object", [stored]],
  ])("misses an entry with %s", async (_label, content) => {
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key, {
      format: "epub",
      converter: "ebook-convert",
      text: "Chapter one.",
      offsetMap: { edits: [] },
    });
    const [file = ""] = readdirSync(join(root, "text-cache"));
    writeFileSync(join(root, "text-cache", file), JSON.stringify(content));
    expect(await cache.get(key)).toBeUndefined();
  });
});
