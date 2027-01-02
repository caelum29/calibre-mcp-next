// FakeLocalFiles keeps the LocalFiles walk contract (#571) over the import folder, built in memory
// under /base, so the use-case tests of folder mode stand on the walk the real adapter gives.
import { describe } from "vitest";
import {
  importFolderPlaces,
  importFolderTree,
  type ImportFolderTree,
} from "../fixtures/import-folder/import-folder.js";
import { describeWalkContract } from "../contracts/local-files-walk.contract.js";
import { describesLockedFile } from "../contracts/local-files-open.contract.js";
import { FakeLocalFiles } from "./fake-local-files.js";

/** The entries with `dir/` before each path. */
const under = (dir: string, entries: Record<string, Uint8Array>) =>
  Object.fromEntries(Object.entries(entries).map(([path, bytes]) => [`${dir}/${path}`, Uint8Array.from(bytes)]));

/** The fake holding the import folder `tree` under /base. */
function fakeImportFolder(tree: ImportFolderTree) {
  const places = importFolderPlaces("/base");
  const links = Object.fromEntries(
    Object.entries(tree.linksOut).map(([path, name]) => [`${places.folder}/${path}`, `${places.outside}/${name}`]),
  );
  const files = { ...under(places.folder, tree.files), ...under(places.outside, tree.outside) };
  return { files: new FakeLocalFiles({ roots: [places.root], files, links }), places };
}

describe("FakeLocalFiles walk contract", () => {
  describeWalkContract(async () => {
    const tree = await importFolderTree();
    return { ...fakeImportFolder(tree), tree };
  });
});

describe("FakeLocalFiles open contract", () => {
  const path = "/books/locked.epub";
  describesLockedFile(() => ({
    files: new FakeLocalFiles({ roots: ["/books"], files: { [path]: "bytes" }, locked: [path] }),
    path,
  }));
});
