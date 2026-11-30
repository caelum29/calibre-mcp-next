// In-memory LocalFiles for use-case tests (#33): files by path under fixed add roots. A path
// outside every root is refused before it is looked up, as the real adapter refuses it before
// reading; every open and every read is recorded.
import type { LocalFile, LocalFiles } from "../../src/app/ports/local-files.js";
import { err, ok, type Result } from "../../src/domain/kernel/result.js";
import type { PathRefusal } from "../../src/domain/write/add-books.js";

export interface FakeLocalFilesOptions {
  /** Add roots, absolute, without a trailing slash. */
  roots: string[];
  /** File contents by absolute path; a string is stored as its UTF-8. */
  files?: Record<string, string | Uint8Array<ArrayBuffer>>;
}

const bytes = (content: string | Uint8Array<ArrayBuffer>) =>
  typeof content === "string" ? new TextEncoder().encode(content) : content;

export class FakeLocalFiles implements LocalFiles {
  readonly #roots: string[];
  readonly #files: Map<string, Uint8Array<ArrayBuffer>>;
  /** Every path `open` was given, in order. */
  readonly opened: string[] = [];
  /** Every path whose bytes were read, in order. */
  readonly read: string[] = [];

  constructor(options: FakeLocalFilesOptions) {
    this.#roots = options.roots;
    this.#files = new Map(Object.entries(options.files ?? {}).map(([path, content]) => [path, bytes(content)]));
  }

  open(path: string): Promise<Result<LocalFile, PathRefusal>> {
    this.opened.push(path);
    if (!this.#roots.some((root) => path.startsWith(`${root}/`))) {
      return Promise.resolve(err({ code: "path_not_allowed", path, roots: [...this.#roots] }));
    }
    const bytes = this.#files.get(path);
    if (!bytes) return Promise.resolve(err({ code: "file_not_found", path }));
    this.read.push(path);
    return Promise.resolve(ok({ path, name: path.slice(path.lastIndexOf("/") + 1), bytes: bytes.slice() }));
  }
}
