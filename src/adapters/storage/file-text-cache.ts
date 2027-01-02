// TextCache adapter (ADR-0019): one JSON file per Book text under <Data directory>/text-cache/, so
// the cache survives restarts and two server processes share it. A file's mtime is its last use, in 1970 for one that
// only batch reads stored; after each write, files of other versions go, then the least recently used files until the
// total is under the limit. An entry keeps the Book text with its Outline sources (ADR-0023) and its Figure inventory (ADR-0058).
// Best effort throughout: an unreadable entry is a miss, a failed write is skipped.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CachedText, DataDir, TextCache, TextCacheKey, TextCacheUse } from "../../app/ports/storage.js";
import type { JsonObject } from "../../domain/kernel/json.js";
import { isConverterLabel } from "../../domain/book-text/converter-label.js";
import { madeFromKey } from "../../domain/book-text/format-stamp.js";
import { decodeOffsetMap, encodeOffsetMap } from "../../domain/book-text/offset-map.js";
import { TEXT_RULES_VERSION, type TextIdentity } from "../../domain/book-text/text-identity.js";
import { FIGURE_RULES_VERSION, type BookFigures } from "../../domain/figures/book-figures.js";
import type { OutlineSources } from "../../domain/outline/outline-sources.js";

/**
 * Bump when the stored fields change: older files then never match a key. A change to how the text
 * comes out is the Text rules version's, not this one's (ADR-0070).
 * 2: Outline sources stored with the text (ADR-0023).
 * 3: EPUB text without Calibre 9.22's entities and comments, its code not unescaped (#1019).
 * 4: the Text fingerprint, the Text rules version and the converter's version (#914).
 * 5: keyed by the Format stamp (ADR-0071): no file of version 4 is asked for again, so eviction deletes them.
 * 6: the Figure inventory stored with the text (#965).
 */
const VERSION = 6;
const SUFFIX = `.v${VERSION}.json`;
// an entry file of any version; temp files end in .tmp and never match
const ANY_VERSION = /\.v\d+\.json$/;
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

/** 2 GB: an entry took 0.79 MB on average on one Mac, so a build of a large Library keeps what it stored (ADR-0060). */
export const TEXT_CACHE_BYTES = 2048 * 1024 * 1024;

/** The last use a cold entry is given: older than any real one, and later for one stored later. */
const coldStamp = (now: number): number => now / 1000;

/** Where the cache lives, how big it may grow, and the clock for recency. */
export interface FileTextCacheOptions {
  dataDir: DataDir;
  /** Total size of the cache files to keep; default {@link TEXT_CACHE_BYTES}. */
  maxBytes?: number | undefined;
  /** Milliseconds since the epoch, for the recency stamps. */
  now?: () => number;
}

interface StoredText extends TextIdentity {
  v: number;
  format: string;
  text: string;
  offsetMap: string;
  outlineSources: OutlineSources;
  figures: BookFigures | undefined;
}

const fileName = (key: TextCacheKey): string =>
  createHash("sha256")
    .update(JSON.stringify([key.libraryId, key.bookId, key.format, madeFromKey(key.madeFrom)]))
    .digest("hex") + SUFFIX;

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optional = (value: unknown, test: (v: unknown) => boolean): boolean => value === undefined || test(value);

const isEpubToc = (value: unknown): boolean =>
  isRecord(value) && Array.isArray(value["entries"]) && Array.isArray(value["anchors"]);

/** Stored Outline sources, or undefined when their shape is wrong: this version wrote them itself. */
function outlineSourcesOf(value: unknown): OutlineSources | undefined {
  if (!isRecord(value)) return undefined;
  const { pdfOutline, epubToc } = value;
  if (!optional(pdfOutline, Array.isArray) || !optional(epubToc, isEpubToc)) return undefined;
  return value;
}

/** Whether our own Figure rules made the stored inventory; its list is as this version wrote it. */
const isOurInventory = (value: unknown): value is BookFigures =>
  isRecord(value) &&
  value["rulesVersion"] === FIGURE_RULES_VERSION &&
  Array.isArray(value["figures"]) &&
  typeof value["uncaptioned"] === "number";

/** How the entry was made, or undefined when a field is wrong or the Text rules version is not ours. */
function identityOf(value: JsonObject): Omit<TextIdentity, "converter"> | undefined {
  const { textFingerprint, textRulesVersion, converterVersion } = value;
  if (textRulesVersion !== TEXT_RULES_VERSION || typeof textFingerprint !== "string") return undefined;
  if (converterVersion !== undefined && typeof converterVersion !== "string") return undefined;
  return { textFingerprint, textRulesVersion, converterVersion };
}

/** The stored entry's fields, or undefined when the shape, a version or the converter label is wrong. */
function storedFields(value: unknown): StoredText | undefined {
  if (!isRecord(value)) return undefined;
  const { v, format, converter, text, offsetMap } = value;
  if (v !== VERSION || typeof format !== "string") return undefined;
  if (!isConverterLabel(converter)) return undefined;
  if (typeof text !== "string" || typeof offsetMap !== "string") return undefined;
  const outlineSources = outlineSourcesOf(value["outlineSources"]);
  const identity = identityOf(value);
  if (!outlineSources || !identity) return undefined;
  // without an inventory of ours the text is as good as before: only its Figures are read again
  const figures = isOurInventory(value["figures"]) ? value["figures"] : undefined;
  return { v, format, converter, text, offsetMap, outlineSources, figures, ...identity };
}

/** The stored entry, or undefined when the JSON is damaged or from another version. */
function parse(raw: string): CachedText | undefined {
  try {
    const stored = storedFields(JSON.parse(raw));
    if (!stored) return undefined;
    const { v: _, offsetMap, ...entry } = stored;
    const map = decodeOffsetMap(offsetMap);
    return map && { ...entry, offsetMap: map };
  } catch {
    return undefined;
  }
}

/** The JSON one entry is stored as: exactly the fields of this version. */
function serialise(entry: CachedText): string {
  const { format, converter, text, offsetMap, outlineSources, figures } = entry;
  const { textFingerprint, textRulesVersion, converterVersion } = entry;
  const stored: StoredText = {
    v: VERSION,
    format,
    converter,
    text,
    offsetMap: encodeOffsetMap(offsetMap),
    outlineSources,
    figures,
    textFingerprint,
    textRulesVersion,
    converterVersion,
  };
  return JSON.stringify(stored);
}

/** A {@link TextCache} of JSON files under `<Data directory>/text-cache/`. */
export function createFileTextCache(options: FileTextCacheOptions): TextCache {
  const maxBytes = options.maxBytes ?? TEXT_CACHE_BYTES;
  const now = options.now ?? Date.now;
  const dir = (): string => join(options.dataDir.root(), "text-cache");
  const touch = (path: string, usedAt = now()): Promise<void> => {
    const at = new Date(usedAt);
    return utimes(path, at, at);
  };
  /** The last use of an entry that is about to be written; a batch read leaves the one it had. */
  const lastUse = async (path: string, { cold }: TextCacheUse): Promise<number> => {
    if (!cold) return now();
    return Math.max(coldStamp(now()), (await statOf(path))?.used ?? 0);
  };

  /**
   * Delete crash-leftover temp files and entries of other versions (outside the budget, they would
   * stay forever), then the least recently used entries until the total fits. `kept` (the entry
   * just written) never goes, and a cold one takes the place of other cold entries only: the total may then be over by
   * it, since the batch read asks for it again at once, for its Figures. A file another process removed first is skipped.
   */
  async function evict(kept: string, { cold }: TextCacheUse): Promise<void> {
    const names = await readdir(dir());
    const at = (n: string) => join(dir(), n);
    const otherVersions = names.filter((n) => ANY_VERSION.test(n) && !n.endsWith(SUFFIX));
    await Promise.all(otherVersions.map((n) => removeQuietly(at(n))));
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
      if (cold && file.used > coldStamp(now())) break;
      await removeQuietly(file.path);
      total -= file.size;
    }
  }

  return {
    async get(key, { cold } = {}) {
      const path = join(dir(), fileName(key));
      const entry = parse(await readFile(path, "utf8").catch(() => ""));
      if (entry && !cold) await touch(path).catch(() => undefined);
      return entry;
    },
    async put(key, entry, use = {}) {
      const stored = serialise(entry);
      // an entry bigger than the whole cache would evict everything, itself included
      if (Buffer.byteLength(stored) > maxBytes) return;
      const path = join(dir(), fileName(key));
      // write then rename: a reader in another process never sees half a file
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        await mkdir(dir(), { recursive: true, mode: DIR_MODE });
        await writeFile(temp, stored, { encoding: "utf8", mode: FILE_MODE });
        const usedAt = await lastUse(path, use);
        await rename(temp, path);
        await touch(path, usedAt);
        await evict(path, use);
      } catch {
        await removeQuietly(temp);
      }
    },
  };
}
