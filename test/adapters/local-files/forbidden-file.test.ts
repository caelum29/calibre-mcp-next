// The LocalFiles adapter (#868): a read the system forbids with EPERM, as macOS privacy protection
// does, is `denied`. No file of a test can be given that answer, so `readFile` gives it.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createLocalFiles } from "../../../src/adapters/local-files/local-files.js";

vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readFile: () => Promise.reject(Object.assign(new Error("operation not permitted"), { code: "EPERM" })),
}));

const root = realpathSync(mkdtempSync(join(tmpdir(), "forbidden-file-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("LocalFiles, a read the system forbids", () => {
  it("refuses the file as file_unreadable (denied)", async () => {
    const path = join(root, "dune.epub");
    writeFileSync(path, "bytes");

    const opened = await createLocalFiles([root]).open(path);

    expect(opened).toEqual({ ok: false, error: { code: "file_unreadable", path, reason: "denied" } });
  });
});
