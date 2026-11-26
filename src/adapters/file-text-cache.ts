// TextCache adapter (ADR-0019): one JSON file per Book text under <Data directory>/text-cache/, so
// the cache survives restarts and two server processes share it. A file's mtime is its last use;
// after each write the least recently used files go until the total is under the limit (~500 MB).
// Best effort throughout: an unreadable entry is a miss, a failed write is skipped.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CachedText, DataDir, TextCache, TextCacheKey } from "../app/ports.js";
import type { JsonObject } from "../domain/json.js";
import { decodeOffsetMap, encodeOffsetMap } from "../domain/normalise/offset-map.js";

/** Bump when the stored shape or the normalisation changes: older files then never match a key. */
const VERSION = 1;
const SUFFIX = `.v${VERSION}.json`;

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

  /** Delete the least recently used entries until the total fits. */
  async function evict(): Promise<void> {
    const names = (await readdir(dir())).filter((n) => n.endsWith(SUFFIX));
    const files = await Promise.all(
      names.map(async (n) => {
        const path = join(dir(), n);
        const s = await stat(path);
        return { path, size: s.size, used: s.mtimeMs };
      }),
    );
    let total = files.reduce((sum, f) => sum + f.size, 0);
    for (const file of files.toSorted((a, b) => a.used - b.used)) {
      if (total <= maxBytes) break;
      await unlink(file.path);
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
      const stored: StoredText = { v: VERSION, ...entry, offsetMap: encodeOffsetMap(entry.offsetMap) };
      const path = join(dir(), fileName(key));
      // write then rename: a reader in another process never sees half a file
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        await mkdir(dir(), { recursive: true });
        await writeFile(temp, JSON.stringify(stored), "utf8");
        await rename(temp, path);
        await touch(path);
        await evict();
      } catch {
        await unlink(temp).catch(() => undefined);
      }
    },
  };
}
