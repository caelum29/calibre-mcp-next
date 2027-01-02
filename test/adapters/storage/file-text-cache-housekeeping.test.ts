// Housekeeping of the file TextCache (PR #89 review): the size limit at its edge, eviction that
// survives a file another process removed first, crash leftovers that do go away, and file modes
// that keep full Book text private to the user.
import { mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createFileTextCache } from "../../../src/adapters/storage/file-text-cache.js";
import type { CachedText, TextCacheKey } from "../../../src/app/ports/storage.js";
import { describeTextCacheLimits } from "../../contracts/text-cache-limits.contract.js";
import { SOME_IDENTITY } from "../../fakes/text-identity.js";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "text-cache-housekeeping-"));
  dirs.push(dir);
  return dir;
}

/** A clock that moves one second per reading, so recency never ties within a millisecond. */
function ticking(): () => number {
  let now = Date.parse("2026-11-26T00:00:00Z");
  return () => (now += 1000);
}

describeTextCacheLimits("files in the Data directory", (maxBytes) => {
  const root = tempRoot();
  return Promise.resolve(createFileTextCache({ dataDir: { root: () => root }, maxBytes, now: ticking() }));
});

const key = (bookId: number): TextCacheKey => ({
  libraryId: "Shelf",
  bookId,
  format: "pdf",
  lastModified: "2026-11-01T00:00:00+00:00",
});
const mode = (path: string): number => statSync(path).mode & 0o777;
const entry = (text: string): CachedText => ({
  format: "pdf",
  text,
  offsetMap: { edits: [] },
  converter: "pdftotext",
  outlineSources: {},
  ...SOME_IDENTITY,
});

describe.skipIf(process.platform === "win32")("file TextCache housekeeping", () => {
  it("still enforces the limit when a listed entry vanished before eviction read it", async () => {
    const root = tempRoot();
    const cache = createFileTextCache({ dataDir: { root: () => root }, maxBytes: 2500, now: ticking() });
    await cache.put(key(1), entry("a".repeat(1000)));
    // listed by readdir, gone for stat: what another process's eviction leaves behind
    symlinkSync(join(root, "nowhere"), join(root, "text-cache", "vanished.v4.json"));
    await cache.put(key(2), entry("b".repeat(1000)));
    await cache.put(key(3), entry("c".repeat(1000)));
    const kept = await Promise.all([1, 2, 3].map(async (id) => (await cache.get(key(id))) !== undefined));
    expect(kept).toEqual([false, true, true]);
  });

  it("deletes temp files a crash left behind for more than an hour, and only those", async () => {
    const root = tempRoot();
    const cache = createFileTextCache({ dataDir: { root: () => root } });
    await cache.put(key(1), entry("first"));
    const stale = join(root, "text-cache", "abc.v3.json.1111.tmp");
    const fresh = join(root, "text-cache", "def.v3.json.2222.tmp");
    writeFileSync(stale, "half");
    writeFileSync(fresh, "half");
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(stale, twoHoursAgo, twoHoursAgo);
    await cache.put(key(2), entry("second"));
    const temps = readdirSync(join(root, "text-cache")).filter((n) => n.endsWith(".tmp"));
    expect(temps).toEqual(["def.v3.json.2222.tmp"]);
  });

  it("keeps the cache directory 0700 and its files 0600: they hold whole Book texts", async () => {
    const root = tempRoot();
    await createFileTextCache({ dataDir: { root: () => root } }).put(key(1), entry("private"));
    const dir = join(root, "text-cache");
    const [file = ""] = readdirSync(dir);
    expect([mode(dir), mode(join(dir, file))]).toEqual([0o700, 0o600]);
  });
});
