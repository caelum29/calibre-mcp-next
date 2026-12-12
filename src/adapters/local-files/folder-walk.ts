// The folder walk of the LocalFiles adapter (ADR-0047, #571): the ebook files under the folder of a
// Folder import, recursively. Entries are classified by the domain's rules; a hidden folder is not
// entered, a link is followed only when its real path is inside the folder's own Add root, and a
// folder reached twice through links is walked once. No file is read: only names, kinds and sizes.
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { err, ok, type Result } from "../../domain/kernel/result.js";
import {
  countSkip,
  inPathOrder,
  byCodeUnits,
  isHidden,
  skipReasonOf,
  type FolderListing,
  type FolderRefusal,
  type SkipReason,
} from "../../domain/write/add-folder.js";
import { isWithin, realPathOf } from "./real-paths.js";

/** What one entry is, once links are followed. */
type EntryKind =
  | { kind: "folder"; real: string }
  | { kind: "file"; size: number }
  | { kind: "skip"; reason: SkipReason };

/** The entries of a folder, or undefined when it cannot be read. */
async function entriesOf(path: string): Promise<Dirent[] | undefined> {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return undefined;
  }
}

/** What is at a real path: a folder, a file with its size, or neither. */
async function kindAt(real: string): Promise<EntryKind> {
  try {
    const info = await stat(real);
    if (info.isDirectory()) return { kind: "folder", real };
    return info.isFile() ? { kind: "file", size: info.size } : { kind: "skip", reason: "not_ebook" };
  } catch {
    return { kind: "skip", reason: "unreadable" };
  }
}

/** One walk: the Add root it stays inside, what it found so far, and the folders it has entered. */
class FolderWalk {
  readonly listing: Omit<FolderListing, "realPath"> = { files: [], skipped: {} };
  readonly #entered = new Set<string>();
  #realRoot = "";

  /** A walk that stays inside `realRoot`; a factory, so no constructor needs a DI token (AGENTS.md). */
  static inside(realRoot: string): FolderWalk {
    const walk = new FolderWalk();
    walk.#realRoot = realRoot;
    return walk;
  }

  /** Walks the folder at `path` (real path `real`), whose entries show under `relative`. */
  async folder(path: string, { real, relative }: { real: string; relative: string }): Promise<boolean> {
    // a link back to a folder already walked would loop forever
    if (this.#entered.has(real)) return true;
    this.#entered.add(real);
    const entries = await entriesOf(path);
    if (entries === undefined) return false;
    // by name, so a folder reached both directly and through a link is always listed under the same path
    entries.sort((a, b) => byCodeUnits(a.name, b.name));
    for (const entry of entries) await this.#entry(entry, { path: join(path, entry.name), relative });
    return true;
  }

  async #entry(entry: Dirent, at: { path: string; relative: string }): Promise<void> {
    const name = entry.name;
    const relative = at.relative === "" ? name : `${at.relative}/${name}`;
    const kind = isHidden(name) ? { kind: "skip" as const, reason: "hidden" as const } : await this.#kindOf(at.path);
    if (kind.kind === "skip") return countSkip(this.listing.skipped, kind.reason);
    if (kind.kind === "folder") {
      if (!(await this.folder(at.path, { real: kind.real, relative }))) countSkip(this.listing.skipped, "unreadable");
      return;
    }
    const reason = skipReasonOf(name, kind.size);
    if (reason !== undefined) return countSkip(this.listing.skipped, reason);
    this.listing.files.push({ path: at.path, relativePath: relative, size: kind.size });
  }

  /** What `path` really is; only a link can lead out of the root, and a socket or pipe is no ebook. */
  async #kindOf(path: string): Promise<EntryKind> {
    const real = await realPathOf(path);
    // a dangling link points nowhere: nothing to read
    if (real === undefined) return { kind: "skip", reason: "unreadable" };
    if (!isWithin(real, this.#realRoot)) return { kind: "skip", reason: "link_out_of_root" };
    return kindAt(real);
  }
}

/** The ebook files under `folder`, or why it is not walked; `realRoots` are the Add roots' real paths. */
export async function walkFolder(
  folder: string,
  { roots, realRoots }: { roots: readonly string[]; realRoots: readonly string[] },
): Promise<Result<FolderListing, FolderRefusal>> {
  const real = await realPathOf(folder);
  // An existing folder is judged by its real path, a missing one by where its path points.
  const where = real ?? resolve(folder);
  const ownRoot = realRoots.find((root) => isWithin(where, root));
  if (ownRoot === undefined) return err({ code: "path_not_allowed", path: folder, roots: [...roots] });
  if (real === undefined) return err({ code: "folder_unreadable", path: folder, reason: "missing" });
  if ((await kindAt(real)).kind !== "folder") {
    return err({ code: "folder_unreadable", path: folder, reason: "not_a_folder" });
  }
  const walk = FolderWalk.inside(ownRoot);
  if (!(await walk.folder(resolve(folder), { real, relative: "" }))) {
    return err({ code: "folder_unreadable", path: folder, reason: "denied" });
  }
  return ok({ realPath: folder, files: inPathOrder(walk.listing.files), skipped: walk.listing.skipped });
}
