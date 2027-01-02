// A server that a script of this repo starts keeps its log, text cache and signing key in this
// checkout, not in the user's Data directory (#891).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { serverEnvironment } from "../../../scripts/lib/tool-eval/server-tools.mjs";

const REPO_ROOT = join(import.meta.dirname, "../../..");
const NO_SERVER = "http://127.0.0.1:1";

describe("the environment of a script's server", () => {
  it("names a Data directory under this checkout's reports/", () => {
    expect(serverEnvironment(NO_SERVER, {})["CALIBRE_MCP_DATA_DIR"]).toBe(join(REPO_ROOT, "reports", "data-dir"));
  });

  it("keeps a Data directory that the caller names", () => {
    const env = serverEnvironment(NO_SERVER, { CALIBRE_MCP_DATA_DIR: "/tmp/one-case" });
    expect(env["CALIBRE_MCP_DATA_DIR"]).toBe("/tmp/one-case");
  });

  it("keeps the caller's gate and the Content Server address", () => {
    const env = serverEnvironment(NO_SERVER, { CALIBRE_MCP_ENABLE_WRITE: "1" });
    expect(env).toMatchObject({ CALIBRE_MCP_ENABLE_WRITE: "1", CALIBRE_MCP_SERVER_URL: NO_SERVER });
  });
});
