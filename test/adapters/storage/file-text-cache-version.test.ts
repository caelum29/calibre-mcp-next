// The file TextCache's version (ADR-0023): a file another version wrote under the same key is a
// miss and is evicted even under budget, and the stored field names are pinned to the version, so a
// field added or removed without a bump fails here.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { CachedText, TextCacheKey } from "../../../src/app/ports/storage.js";
import { FIGURE_RULES_VERSION } from "../../../src/domain/figures/book-figures.js";
import { SOME_IDENTITY, SOME_STAMP } from "../../fakes/text-identity.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "text-cache-version-"));
  dirs.push(dir);
  return dir;
}

// Bump the version with the field set: a reader of the old shape must never take the new one.
const FIELDS_V6 = ["converter", "converterVersion", "figures", "format", "offsetMap", "outlineSources", "text"];
const FIELDS_BY_VERSION = new Map([[6, [...FIELDS_V6, "textFingerprint", "textRulesVersion", "v"]]]);

const key = (bookId: number): TextCacheKey => ({
  libraryId: "Shelf",
  bookId,
  format: "pdf",
  madeFrom: SOME_STAMP,
});
const entry: CachedText = {
  format: "pdf",
  text: "Page one.\fPage two.",
  offsetMap: { edits: [] },
  converter: "pdftotext",
  outlineSources: { pdfOutline: [{ title: "Page two", page: 2, level: 1 }] },
  converterVersion: "26.11.0",
  figures: { rulesVersion: FIGURE_RULES_VERSION, figures: [], uncaptioned: 2 },
  ...SOME_IDENTITY,
};
// what version 1 stored: no Outline sources
const versionOne = { v: 1, format: "pdf", converter: "pdftotext", text: "Page one.", offsetMap: "m1:" };

// any stored entry: its version, and whatever fields that version wrote
const storedShape = z.looseObject({ v: z.number() });

/** The one cache file in `root`, its path and its JSON. */
function onlyFile(root: string) {
  const [name = ""] = readdirSync(join(root, "text-cache"));
  const path = join(root, "text-cache", name);
  return { path, json: storedShape.parse(JSON.parse(readFileSync(path, "utf8"))) };
}

describe("file TextCache version", () => {
  it("stores exactly the fields its version names", async () => {
    const root = tempRoot();
    await createFileTextCache({ dataDir: { root: () => root } }).put(key(1), entry);
    const { json } = onlyFile(root);
    expect(Object.keys(json).toSorted()).toEqual(FIELDS_BY_VERSION.get(json.v));
  });

  it("misses a version-1 file under the same key", async () => {
    const root = tempRoot();
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key(1), entry);
    const { path } = onlyFile(root);
    rmSync(path);
    writeFileSync(path.replace(/\.v\d+\.json$/, ".v1.json"), JSON.stringify(versionOne));
    expect(await cache.get(key(1))).toBeUndefined();
  });

  // version 4 keyed its files by the Book's last_modified (#915): none can be read again
  it("evicts the files of version 4", async () => {
    const root = tempRoot();
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key(1), entry);
    const { path, json } = onlyFile(root);
    const old = path.replace(/\.v\d+\.json$/, ".v4.json");
    writeFileSync(old, JSON.stringify({ ...json, v: 4 }));
    await cache.put(key(2), entry);
    expect(existsSync(old)).toBe(false);
  });

  // an older version, and a newer one that ran on the same Data directory before a downgrade
  it.each([".v1.json", ".v12.json"])("evicts %s files even when the total is under budget", async (suffix) => {
    const root = tempRoot();
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key(1), entry);
    const old = onlyFile(root).path.replace(/\.v\d+\.json$/, suffix);
    writeFileSync(old, JSON.stringify(versionOne));
    await cache.put(key(2), entry);
    expect([existsSync(old), readdirSync(join(root, "text-cache")).length]).toEqual([false, 2]);
  });
});
