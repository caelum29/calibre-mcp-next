// In-memory LocalFiles for use-case tests (#33, #571): files by path under fixed add roots, plus
// links, empty folders and unreadable folders for the folder walk. A path outside every root is
// refused before it is looked up, as the real adapter refuses it before reading; every open and
// every read is recorded. The walk classifies entries with the domain's rules, as the adapter does.
import { posix } from "node:path";
import type { LocalFile, LocalFiles } from "../../src/app/ports/local-files.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import {
  countSkip,
  inPathOrder,
  isHidden,
  skipReasonOf,
  type FolderFile,
  type FolderListing,
  type FolderRefusal,
} from "../../src/domain/write/add-folder.js";
import type { PathRefusal } from "../../src/domain/write/add-books.js";

export interface FakeLocalFilesOptions {
  /** Add roots, absolute, without a trailing slash. */
  roots: string[];
  /** File contents by absolute path; a string is stored as its UTF-8. */
  files?: Record<string, string | Uint8Array<ArrayBuffer>>;
  /** Links to files: the link's absolute path to its target's. */
  links?: Record<string, string>;
  /** Folders with nothing in them; a folder holding a file or a link exists without being listed. */
  folders?: string[];
  /** Folders whose entries cannot be read. */
  unreadable?: string[];
  /** Files the walk lists and `open` may not read (no permission). */
  locked?: string[];
  /** The size the walk reports for a file in place of its content's, by absolute path: a file too big to hold. */
  sizes?: Record<string, number>;
}

const bytes = (content: string | Uint8Array<ArrayBuffer>) =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export class FakeLocalFiles implements LocalFiles {
  readonly #roots: string[];
  readonly #files: Map<string, Uint8Array<ArrayBuffer>>;
  readonly #links: Map<string, string>;
  readonly #folders: Set<string>;
  readonly #unreadable: Set<string>;
  readonly #sizes: Map<string, number>;
  readonly #locked: Set<string>;
  /** Every path `open` was given, in order. */
  readonly opened: string[] = [];
  /** Every path whose bytes were read, in order. */
  readonly read: string[] = [];
  /** Every folder `walk` was given, in order. */
  readonly walked: string[] = [];

  constructor(options: FakeLocalFilesOptions) {
    this.#roots = options.roots;
    this.#files = new Map(Object.entries(options.files ?? {}).map(([path, content]) => [path, bytes(content)]));
    this.#links = new Map(Object.entries(options.links ?? {}));
    this.#folders = new Set(options.folders ?? []);
    this.#unreadable = new Set(options.unreadable ?? []);
    this.#sizes = new Map(Object.entries(options.sizes ?? {}));
    this.#locked = new Set(options.locked ?? []);
  }

  open(path: string): Promise<Result<LocalFile, PathRefusal>> {
    this.opened.push(path);
    // a link is judged by its target, as the real adapter judges the real path
    const real = this.#links.get(path) ?? posix.normalize(path);
    if (!this.#inside(real)) {
      return Promise.resolve(err({ code: "path_not_allowed", path, roots: [...this.#roots] }));
    }
    const bytes = this.#files.get(real);
    if (!bytes) return Promise.resolve(err({ code: "file_not_found", path }));
    if (this.#locked.has(real)) return Promise.resolve(err({ code: "file_unreadable", path, reason: "denied" }));
    this.read.push(real);
    return Promise.resolve(ok({ path: real, name: nameOf(real), bytes: bytes.slice() }));
  }

  walk(path: string): Promise<Result<FolderListing, FolderRefusal>> {
    this.walked.push(path);
    return Promise.resolve(this.#walk(path));
  }

  #walk(path: string): Result<FolderListing, FolderRefusal> {
    // `..` is resolved first, as the real adapter judges the real path
    const folder = posix.normalize(path);
    const root = this.#roots.find((r) => folder.startsWith(`${r}/`) || folder === r);
    if (root === undefined) return err({ code: "path_not_allowed", path, roots: [...this.#roots] });
    if (this.#files.has(folder) || this.#links.has(folder)) {
      return err({ code: "folder_unreadable", path, reason: "not_a_folder" });
    }
    if (!this.#isFolder(folder)) return err({ code: "folder_unreadable", path, reason: "missing" });
    if (this.#unreadable.has(folder)) return err({ code: "folder_unreadable", path, reason: "denied" });
    const listing: Omit<FolderListing, "realPath"> = { files: [], skipped: {} };
    this.#walkInto(listing, { folder, dir: folder, root });
    return ok({ realPath: folder, files: inPathOrder(listing.files), skipped: listing.skipped });
  }

  /** Adds the entries of `dir` to `listing`, folders recursively. */
  #walkInto(listing: Omit<FolderListing, "realPath">, walk: { folder: string; dir: string; root: string }): void {
    const { folder, dir, root } = walk;
    for (const name of this.#children(dir)) {
      const path = `${dir}/${name}`;
      const reason = this.#skipOf(name, { path, root });
      if (reason !== undefined) countSkip(listing.skipped, reason);
      else if (this.#isFolder(path)) this.#walkInto(listing, { ...walk, dir: path });
      else listing.files.push({ path, relativePath: path.slice(folder.length + 1), size: this.#sizeOf(path) });
    }
  }

  /** Why the entry at `path` is skipped; undefined for a folder to walk or a file to add. A link must stay in `root`. */
  #skipOf(name: string, { path, root }: { path: string; root: string }): ReturnType<typeof skipReasonOf> {
    if (isHidden(name)) return "hidden";
    if (this.#unreadable.has(path)) return "unreadable";
    const target = this.#links.get(path);
    if (target !== undefined && !target.startsWith(`${root}/`)) return "link_out_of_root";
    if (this.#isFolder(path)) return undefined;
    if (!this.#files.has(target ?? path)) return "unreadable";
    return skipReasonOf(name, this.#sizeOf(path));
  }

  #sizeOf(path: string): FolderFile["size"] {
    const real = this.#links.get(path) ?? path;
    return this.#sizes.get(real) ?? this.#files.get(real)?.length ?? 0;
  }

  /** The names directly inside `dir`, of files, links and folders alike. */
  #children(dir: string): string[] {
    const prefix = `${dir}/`;
    const known = [...this.#files.keys(), ...this.#links.keys(), ...this.#folders, ...this.#unreadable];
    const names = known.flatMap((path) =>
      path.startsWith(prefix) ? [path.slice(prefix.length).split("/")[0] ?? ""] : [],
    );
    return [...new Set(names)].toSorted();
  }

  #isFolder(path: string): boolean {
    if (this.#files.has(path) || this.#links.has(path)) return false;
    return (
      this.#folders.has(path) ||
      this.#unreadable.has(path) ||
      this.#roots.includes(path) ||
      this.#children(path).length > 0
    );
  }

  /** Inside an Add root. */
  #inside(path: string): boolean {
    return this.#roots.some((root) => path.startsWith(`${root}/`));
  }
}
