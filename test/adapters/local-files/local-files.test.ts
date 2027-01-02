// The LocalFiles adapter (#33): a path is read only when its real path, links resolved, is a
// regular file inside an add root (CALIBRE_MCP_ADD_ROOTS). Runs on a temporary directory.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalFiles } from "../../../src/adapters/local-files/local-files.js";
import { describesLockedFile } from "../../contracts/local-files-open.contract.js";

const base = realpathSync(mkdtempSync(join(tmpdir(), "local-files-")));
const root = join(base, "books");
const outside = join(base, "private");
mkdirSync(root);
mkdirSync(outside);
mkdirSync(join(root, "folder"));
writeFileSync(join(root, "dune.epub"), "dune bytes");
writeFileSync(join(outside, "secret.pdf"), "secret");
symlinkSync(join(outside, "secret.pdf"), join(root, "escape.pdf"));
symlinkSync(join(root, "dune.epub"), join(outside, "link-in.epub"));
writeFileSync(join(root, "locked.epub"), "locked bytes");
chmodSync(join(root, "locked.epub"), 0o000);
// sparse: past the 2 GiB that Node reads in one piece, with no bytes on disk
writeFileSync(join(root, "huge.pdf"), "");
truncateSync(join(root, "huge.pdf"), 2 ** 31 + 1);
afterAll(() => rmSync(base, { recursive: true, force: true }));

const files = createLocalFiles([root, join(base, "no-such-root")]);

describe("LocalFiles", () => {
  it("reads a file inside a root, with its real path and name", async () => {
    const opened = await files.open(join(root, "dune.epub"));
    expect(opened.ok && { ...opened.value, bytes: new TextDecoder().decode(opened.value.bytes) }).toEqual({
      path: join(root, "dune.epub"),
      name: "dune.epub",
      bytes: "dune bytes",
    });
  });

  it.each([
    ["a file outside every root", () => join(outside, "secret.pdf")],
    ["a link inside a root to a file outside", () => join(root, "escape.pdf")],
    ["a .. path out of a root", () => join(root, "..", "private", "secret.pdf")],
    ["a root itself", () => root],
  ])("refuses %s as path_not_allowed, naming the roots", async (_, path) => {
    expect(await files.open(path())).toEqual({
      ok: false,
      error: { code: "path_not_allowed", path: path(), roots: [root, join(base, "no-such-root")] },
    });
  });

  it("reads a link outside the roots whose real file is inside one", async () => {
    const opened = await files.open(join(outside, "link-in.epub"));
    expect(opened.ok && opened.value.path).toBe(join(root, "dune.epub"));
  });

  it.each([
    ["a path with no file", () => join(root, "missing.pdf")],
    ["a directory", () => join(root, "folder")],
  ])("refuses %s as file_not_found", async (_, path) => {
    expect(await files.open(path())).toEqual({ ok: false, error: { code: "file_not_found", path: path() } });
  });

  it("refuses everything with no roots set", async () => {
    expect(await createLocalFiles([]).open(join(root, "dune.epub"))).toMatchObject({
      ok: false,
      error: { code: "path_not_allowed", roots: [] },
    });
  });

  describesLockedFile(() => ({ files, path: join(root, "locked.epub") }), process.getuid?.() === 0);

  it("refuses a file too large to read in one piece as file_unreadable", async () => {
    const path = join(root, "huge.pdf");

    expect(await files.open(path)).toEqual({
      ok: false,
      error: { code: "file_unreadable", path, reason: "too_large" },
    });
  });
});
