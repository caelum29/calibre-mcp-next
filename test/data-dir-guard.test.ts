// #69 review: no test reaches the real Data directory. vitest's setup gives every test file a temp
// CALIBRE_MCP_DATA_DIR, so a Data directory or logger built from process.env lands under the temp dir.
import { homedir, tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDataDir } from "../src/adapters/storage/data-dir.js";

describe("the Data directory inside vitest", () => {
  it("resolves under the temp dir, never under the home directory", () => {
    const root = realpathSync(createDataDir(process.env).root());
    expect(root.startsWith(realpathSync(tmpdir()))).toBe(true);
    expect(root.startsWith(homedir())).toBe(false);
  });
});
