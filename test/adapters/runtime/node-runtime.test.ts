import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNodeRuntime } from "../../../src/adapters/runtime/node-runtime.js";

describe("node runtime adapter", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "cmcp-runtime-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Writes `contents` as package.json in the temp dir and returns its URL. */
  function writePackageJson(contents: string): URL {
    const file = path.join(dir, "package.json");
    writeFileSync(file, contents);
    return pathToFileURL(file);
  }

  it("reads name and version from the package.json it is given", () => {
    const runtime = createNodeRuntime(writePackageJson(JSON.stringify({ name: "fixture", version: "9.8.7" })));
    expect(runtime.serverName()).toBe("fixture");
    expect(runtime.serverVersion()).toBe("9.8.7");
  });

  it("falls back to an unknown version when there is no package.json", () => {
    const runtime = createNodeRuntime(pathToFileURL(path.join(dir, "package.json")));
    expect([runtime.serverName(), runtime.serverVersion()]).toEqual(["calibre-mcp-next", "0.0.0-unknown"]);
  });

  it.each([
    ["invalid JSON", "{ name: fixture"],
    ["a numeric version", JSON.stringify({ name: "fixture", version: 987 })],
    ["a numeric name", JSON.stringify({ name: 42, version: "9.8.7" })],
    ["no version", JSON.stringify({ name: "fixture" })],
    ["no name", JSON.stringify({ version: "9.8.7" })],
    ["a JSON null", "null"],
    ["a JSON string", JSON.stringify("fixture 9.8.7")],
  ])("falls back to an unknown version when package.json has %s", (_case, contents) => {
    const runtime = createNodeRuntime(writePackageJson(contents));
    expect([runtime.serverName(), runtime.serverVersion()]).toEqual(["calibre-mcp-next", "0.0.0-unknown"]);
  });

  it("reads the repository's package.json when given no location", () => {
    const repo: unknown = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
    const runtime = createNodeRuntime();
    expect(repo).toMatchObject({ name: runtime.serverName(), version: runtime.serverVersion() });
  });

  it("reports facts from the process", () => {
    const uptimeSecondsBefore = process.uptime();
    const runtime = createNodeRuntime();
    expect(runtime.nodeVersion()).toBe(process.version);
    // milliseconds, not seconds: at least the process uptime read just before, times 1000
    expect(runtime.uptimeMs()).toBeGreaterThanOrEqual(uptimeSecondsBefore * 1000);
  });
});
