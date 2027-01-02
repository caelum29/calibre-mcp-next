// The LocalFiles adapter (#868): a file that goes away, or whose read fails, after it passed the
// check is a Result. Real files; only the moment between `stat` and `readFile` is taken over.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, type Stats, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createLocalFiles } from "../../../src/adapters/local-files/local-files.js";

const between = vi.hoisted(() => ({ checkAndRead: (_path: string): void => {} }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<{ stat: (path: string) => Promise<Stats> }>();
  const stat = async (path: string) => {
    const found = await fs.stat(path);
    between.checkAndRead(path);
    return found;
  };
  return { ...fs, stat };
});

const root = realpathSync(mkdtempSync(join(tmpdir(), "removed-file-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("LocalFiles, a file changed between the check and the read", () => {
  it.each([
    { name: "removed", refusal: { code: "file_not_found" }, change: (path: string) => rmSync(path) },
    {
      name: "turned into a folder",
      refusal: { code: "file_unreadable", reason: "read_failed" },
      change: (path: string) => {
        rmSync(path);
        mkdirSync(path);
      },
    },
  ])("refuses a file $name with $refusal.code", async ({ name, refusal, change }) => {
    const path = join(root, `${name}.epub`);
    writeFileSync(path, "bytes");
    between.checkAndRead = (checked) => {
      if (checked === path) change(path);
    };

    const opened = await createLocalFiles([root]).open(path);

    expect(opened).toEqual({ ok: false, error: { ...refusal, path } });
  });
});
