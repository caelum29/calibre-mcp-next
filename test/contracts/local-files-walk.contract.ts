// What LocalFiles.walk promises (#571, ADR-0047), over the import folder: the ebook files in path
// order with their sizes and paths, the skipped counts, and the refusals of the folder itself. Run
// against the real adapter on a temporary folder and against FakeLocalFiles, so the use-case tests
// cannot pass on a walk the file system does not give.
import { expect, it } from "vitest";
import type { LocalFiles } from "../../src/app/ports/local-files.js";
import {
  IMPORT_FOLDER_WALK,
  type ImportFolderPlaces,
  type ImportFolderTree,
} from "../fixtures/import-folder/import-folder.js";

/** LocalFiles over the import folder, with the one Add root `places.root`. */
export interface WalkWorld {
  files: LocalFiles;
  places: ImportFolderPlaces;
  tree: ImportFolderTree;
}

/** The walk cases of the LocalFiles contract. */
export function describeWalkContract(makeWorld: () => Promise<WalkWorld>): void {
  it("lists the ebook files under the folder in path order, each with its path and size", async () => {
    const { files, places, tree } = await makeWorld();

    const walked = await files.walk(places.folder);

    expect(walked.ok && walked.value.files).toEqual(
      IMPORT_FOLDER_WALK.files.map((relativePath) => ({
        path: `${places.folder}/${relativePath}`,
        relativePath,
        size: tree.files[relativePath]?.length,
      })),
    );
  });

  it("gives the folder's real path, however the folder is named", async () => {
    const { files, places } = await makeWorld();

    const walked = await files.walk(`${places.folder}/../Scans`);

    expect(walked.ok && walked.value.realPath).toBe(places.folder);
  });

  it("counts the hidden, partial, empty and non-ebook entries and the link out of the root", async () => {
    const { files, places } = await makeWorld();

    const walked = await files.walk(places.folder);

    expect(walked.ok && walked.value.skipped).toEqual(IMPORT_FOLDER_WALK.skipped);
  });

  it("walks an Add root itself, its paths relative to it", async () => {
    const { files, places } = await makeWorld();

    const walked = await files.walk(places.root);

    expect(walked.ok && walked.value.files.map((f) => f.relativePath)).toEqual(
      IMPORT_FOLDER_WALK.files.map((path) => `Scans/${path}`),
    );
  });

  it("refuses a folder outside every Add root as path_not_allowed, naming the roots", async () => {
    const { files, places } = await makeWorld();

    expect(await files.walk(places.outside)).toEqual({
      ok: false,
      error: { code: "path_not_allowed", path: places.outside, roots: [places.root] },
    });
  });

  it("refuses a .. path out of the Add root as path_not_allowed", async () => {
    const { files, places } = await makeWorld();
    const path = `${places.root}/../private`;

    expect(await files.walk(path)).toMatchObject({ ok: false, error: { code: "path_not_allowed", path } });
  });

  it.each([
    ["missing", (p: ImportFolderPlaces) => `${p.folder}/Nope`],
    ["not_a_folder", (p: ImportFolderPlaces) => `${p.folder}/go-in-practice.pdf`],
  ] as const)("refuses a folder it cannot walk as folder_unreadable (%s)", async (reason, pathOf) => {
    const { files, places } = await makeWorld();
    const path = pathOf(places);

    expect(await files.walk(path)).toEqual({ ok: false, error: { code: "folder_unreadable", path, reason } });
  });
}
