// TextCache adapter (ADR-0019): one JSON file per Book text under <Data directory>/text-cache/, so
// the cache survives restarts and two server processes share it. A file's mtime is its last use;
// after each write the least recently used files go until the total is under the limit (~500 MB).
// Best effort throughout: an unreadable entry is a miss, a failed write is skipped.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CachedText, DataDir, TextCache, TextCacheKey } from "../../app/ports/storage.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { decodeOffsetMap, encodeOffsetMap } from "../../domain/book-text/offset-map.js";

/** Bump when the stored shape or the normalisation changes: older files then never match a key. */
const VERSION = 1;
const SUFFIX = `.v${VERSION}.json`;
/** A temp file this old is a crash leftover: no write takes an hour. */
const STALE_TEMP_MS = 60 * 60 * 1000;
// whole Book texts: readable by the user who runs the server only, like the Signer key
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

interface CacheFile {
  path: string;
  size: number;
  used: number;
}

/** The file's size and last use; undefined when another process removed it after the listing. */
const statOf = (path: string): Promise<CacheFile | undefined> =>
  stat(path).then(
    (s) => ({ path, size: s.size, used: s.mtimeMs }),
    () => undefined,
  );

const removeQuietly = (path: string): Promise<void> => unlink(path).catch(() => undefined);

/** Where the cache lives, how big it may grow, and the clock for recency. */
export interface FileTextCacheOptions {
  dataDir: DataDir;
  /** Total size of the cache files to keep; default 500 MB. */
  maxBytes?: number;
  /** Milliseconds since the epoch, for the recency stamps. */
  now?: () => number;
}

interface StoredText {
  v: number;
  format: string;
  converter: string;
  text: string;
  offsetMap: string;
}

const fileName = (key: TextCacheKey): string =>
  createHash("sha256")
    .update(JSON.stringify([key.libraryId, key.bookId, key.format, key.lastModified]))
    .digest("hex") + SUFFIX;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The stored entry's fields, or undefined when the shape or the version is wrong. */
function storedFields(value: unknown): StoredText | undefined {
  if (!isRecord(value)) return undefined;
  const { v, format, converter, text, offsetMap } = value;
  if (v !== VERSION || typeof format !== "string" || typeof converter !== "string") return undefined;
  if (typeof text !== "string" || typeof offsetMap !== "string") return undefined;
  return { v, format, converter, text, offsetMap };
}

/** The stored entry, or undefined when the JSON is damaged or from another version. */
function parse(raw: string): CachedText | undefined {
  try {
    const stored = storedFields(JSON.parse(raw));
    if (!stored) return undefined;
    const { format, converter, text } = stored;
    const map = decodeOffsetMap(stored.offsetMap);
    return map && { format, converter, text, offsetMap: map };
  } catch {
    return undefined;
  }
}

/** A {@link TextCache} of JSON files under `<Data directory>/text-cache/`. */
export function createFileTextCache(options: FileTextCacheOptions): TextCache {
  const maxBytes = options.maxBytes ?? 500 * 1024 * 1024;
  const now = options.now ?? Date.now;
  const dir = (): string => join(options.dataDir.root(), "text-cache");
  const touch = (path: string): Promise<void> => {
    const at = new Date(now());
    return utimes(path, at, at);
  };

  /**
   * Delete crash-leftover temp files, then the least recently used entries until the total fits.
   * `kept` (the entry just written) never goes. A file another process removed first is skipped.
   */
  async function evict(kept: string): Promise<void> {
    const names = await readdir(dir());
    const at = (n: string) => join(dir(), n);
    const temps = (await Promise.all(names.filter((n) => n.endsWith(".tmp")).map((n) => statOf(at(n))))).filter(
      (f) => f !== undefined && now() - f.used > STALE_TEMP_MS,
    );
    await Promise.all(temps.map((f) => f && removeQuietly(f.path)));
    const entries = (await Promise.all(names.filter((n) => n.endsWith(SUFFIX)).map((n) => statOf(at(n))))).filter(
      (f) => f !== undefined,
    );
    let total = entries.reduce((sum, f) => sum + f.size, 0);
    for (const file of entries.toSorted((a, b) => a.used - b.used)) {
      if (total <= maxBytes) break;
      if (file.path === kept) continue;
      await removeQuietly(file.path);
      total -= file.size;
    }
  }

  return {
    async get(key) {
      const path = join(dir(), fileName(key));
      const entry = parse(await readFile(path, "utf8").catch(() => ""));
      if (entry) await touch(path).catch(() => undefined);
      return entry;
    },
    async put(key, entry) {
      const stored = JSON.stringify({ v: VERSION, ...entry, offsetMap: encodeOffsetMap(entry.offsetMap) });
      // an entry bigger than the whole cache would evict everything, itself included
      if (Buffer.byteLength(stored) > maxBytes) return;
      const path = join(dir(), fileName(key));
      // write then rename: a reader in another process never sees half a file
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        await mkdir(dir(), { recursive: true, mode: DIR_MODE });
        await writeFile(temp, stored, { encoding: "utf8", mode: FILE_MODE });
        await rename(temp, path);
        await touch(path);
        await evict(path);
      } catch {
        await removeQuietly(temp);
      }
    },
  };
}
