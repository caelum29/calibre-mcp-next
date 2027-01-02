// What LocalFiles.open promises for a file it cannot read (#868): a Result, never a throw. It runs
// against the real adapter on a file with no read permission and against FakeLocalFiles.
import { expect, it } from "vitest";
import type { LocalFiles } from "../../src/app/ports/local-files.js";

/** LocalFiles and a file inside its Add root that it may not read. */
export interface LockedFile {
  files: LocalFiles;
  path: string;
}

/** The unreadable-file case of the LocalFiles contract; `asRoot` skips it, as root reads every file. */
export function describesLockedFile(locked: () => LockedFile, asRoot = false): void {
  it.skipIf(asRoot)("refuses a file it may not read as file_unreadable (needs a non-root user)", async () => {
    const { files, path } = locked();

    expect(await files.open(path)).toEqual({ ok: false, error: { code: "file_unreadable", path, reason: "denied" } });
  });
}
