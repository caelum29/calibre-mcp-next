// The LocalFiles adapter's folder walk (#571, ADR-0047) on a temporary folder: the walk contract over
// the import folder, and what only a real file system has: a link to a folder inside the root is
// followed, a link loop is walked once, a dangling link and a folder without permission are
// counted unreadable, and a folder named through a link from outside the root is judged by its real path.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalFiles } from "../../../src/adapters/local-files/local-files.js";
import { describeWalkContract } from "../../contracts/local-files-walk.contract.js";
import { IMPORT_FOLDER_WALK, importFolderTree, writeImportFolder } from "../../fixtures/import-folder/import-folder.js";

const locked: string[] = [];
const bases: string[] = [];
afterAll(() => {
  // a folder without permission cannot be removed until it has one again
  for (const path of locked) chmodSync(path, 0o755);
  for (const base of bases) rmSync(base, { recursive: true, force: true });
});

/** A fresh base folder with the import folder, LocalFiles over its Add root. */
async function importWorld() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "folder-walk-")));
  bases.push(base);
  const tree = await importFolderTree();
  const places = writeImportFolder(base, tree);
  return { files: createLocalFiles([places.root]), places, tree };
}

/** The import world plus the real-only entries in the Add root's folder Linked. */
async function realWorld() {
  const { files, places } = await importWorld();
  const linked = join(places.root, "Linked");
  mkdirSync(join(linked, "real", "deep"), { recursive: true });
  writeFileSync(join(linked, "real", "deep", "book.epub"), "epub bytes");
  // a link to a folder inside the root, and one back to its own parent
  symlinkSync(join(linked, "real"), join(linked, "shortcut"));
  symlinkSync(linked, join(linked, "real", "loop"));
  symlinkSync(join(linked, "gone.pdf"), join(linked, "dangling.pdf"));
  mkdirSync(join(linked, "locked"));
  writeFileSync(join(linked, "locked", "inside.pdf"), "pdf bytes");
  chmodSync(join(linked, "locked"), 0o000);
  locked.push(join(linked, "locked"));
  // a link outside the root that leads to the import folder
  symlinkSync(places.folder, join(places.outside, "scans-link"));
  return { files, places, linked };
}

describe("LocalFiles walk contract, real adapter", () => {
  describeWalkContract(importWorld);
});

describe("LocalFiles walk, on a real file system", () => {
  // root ignores permissions, so the locked folder would be read: the counts then differ
  const asRoot = process.getuid?.() === 0;

  it.skipIf(asRoot)("follows links inside the root once, and counts a dangling link and a locked folder", async () => {
    const { files, linked } = await realWorld();

    const walked = await files.walk(linked);

    expect(walked.ok && [walked.value.files.map((f) => f.relativePath), walked.value.skipped]).toEqual([
      ["real/deep/book.epub"],
      { unreadable: 2 },
    ]);
  });

  it("walks a folder named through a link outside the root by its real path", async () => {
    const { files, places } = await realWorld();

    const walked = await files.walk(join(places.outside, "scans-link"));

    expect(walked.ok && walked.value.files.map((f) => f.relativePath)).toContain("go-in-practice.pdf");
  });

  it("counts a named pipe as not_ebook", async () => {
    const { files, places } = await importWorld();
    const pipes = join(places.root, "Pipes");
    mkdirSync(pipes);
    execFileSync("mkfifo", [join(pipes, "feed.pdf")]);

    const walked = await files.walk(pipes);

    expect(walked.ok && walked.value.skipped).toEqual({ not_ebook: 1 });
  });

  it("follows a link to the folder's own Add root, and skips one into another Add root", async () => {
    const { places } = await importWorld();
    const other = join(places.outside, "other-root");
    mkdirSync(other);
    writeFileSync(join(other, "elsewhere.epub"), "epub bytes");
    const folder = join(places.root, "Links");
    mkdirSync(folder);
    symlinkSync(places.root, join(folder, "up"));
    symlinkSync(other, join(folder, "across"));

    const walked = await createLocalFiles([places.root, other]).walk(folder);

    expect(walked.ok && [walked.value.files.map((f) => f.relativePath), walked.value.skipped]).toEqual([
      expect.arrayContaining(["up/Scans/go-in-practice.pdf"]),
      { ...IMPORT_FOLDER_WALK.skipped, link_out_of_root: 2 },
    ]);
  });

  it("refuses a locked folder as folder_unreadable (denied)", async () => {
    const { files, linked } = await realWorld();
    const path = join(linked, "locked");

    expect(asRoot || (await files.walk(path))).toEqual(
      asRoot || { ok: false, error: { code: "folder_unreadable", path, reason: "denied" } },
    );
  });
});
