// vitest setup (#69 review): every test file runs with a fresh temp CALIBRE_MCP_DATA_DIR unless it set
// one, so nothing built from process.env (CalibreCoreModule, processLog, the text cache) reaches the
// real Data directory in the home directory.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

if (process.env["CALIBRE_MCP_DATA_DIR"] === undefined) {
  const dir = mkdtempSync(path.join(tmpdir(), "cmcp-vitest-"));
  process.env["CALIBRE_MCP_DATA_DIR"] = dir;
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env["CALIBRE_MCP_DATA_DIR"];
  });
}
