// The file TextCache in a temporary Data directory: the port's contract, plus what only files
// have: entries survive a new process, and a damaged file is a miss, not a failure.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { CachedText, TextCacheKey } from "../../../src/app/ports/storage.js";
import { describeTextCacheContract } from "../../contracts/text-cache.contract.js";
import { SOME_IDENTITY } from "../../fakes/text-identity.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "text-cache-"));
  dirs.push(dir);
  return dir;
}

/** A clock that moves one second per reading, so recency never ties within a millisecond. */
function ticking(): () => number {
  let now = Date.parse("2026-11-26T00:00:00Z");
  return () => (now += 1000);
}

describeTextCacheContract("files in the Data directory", (maxBytes) => {
  const root = tempDataDir();
  return Promise.resolve(createFileTextCache({ dataDir: { root: () => root }, maxBytes, now: ticking() }));
});

const key: TextCacheKey = { libraryId: "Shelf", bookId: 3, format: "pdf", lastModified: "2026-11-01T00:00:00+00:00" };
const entry: CachedText = {
  format: "pdf",
  text: "Page one.\fPage two.",
  offsetMap: { edits: [] },
  converter: "pdftotext",
  outlineSources: {},
  ...SOME_IDENTITY,
};

describe("file TextCache", () => {
  it("keeps entries for a new instance on the same Data directory (a restarted server)", async () => {
    const root = tempDataDir();
    await createFileTextCache({ dataDir: { root: () => root } }).put(key, entry);
    expect(await createFileTextCache({ dataDir: { root: () => root } }).get(key)).toEqual(entry);
  });

  it("writes under text-cache/ in the Data directory, creating it on first write", async () => {
    const root = join(tempDataDir(), "not-yet");
    await createFileTextCache({ dataDir: { root: () => root } }).put(key, entry);
    expect(readdirSync(join(root, "text-cache"))).toHaveLength(1);
  });

  it("misses a damaged entry instead of failing", async () => {
    const root = tempDataDir();
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key, entry);
    const [file = ""] = readdirSync(join(root, "text-cache"));
    writeFileSync(join(root, "text-cache", file), '{"v":2,"text":');
    expect(await cache.get(key)).toBeUndefined();
  });

  it("misses everything when the Data directory cannot be read", async () => {
    const root = join(tempDataDir(), "file");
    writeFileSync(root, "a file where the directory should be");
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key, entry);
    expect(await cache.get(key)).toBeUndefined();
  });
});
