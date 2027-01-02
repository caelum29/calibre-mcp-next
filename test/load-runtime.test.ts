// loadRuntime is the one place an environment becomes values (#596, ADR-0019): each variable the
// server takes is handed to it here, never set on the test process.
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSettings } from "../src/adapters/runtime/env-settings.js";
import { loadRuntime } from "../src/load-runtime.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cmcp-runtime-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const load = (env: NodeJS.ProcessEnv = {}) => loadRuntime({ CALIBRE_MCP_DATA_DIR: root, ...env });

describe("loadRuntime", () => {
  it("parses Settings from the environment it is given", () => {
    const env = { CALIBRE_MCP_SERVER_URL: "http://127.0.0.1:9", CALIBRE_MCP_ENABLE_WRITE: "1" };
    expect(load(env).settings).toEqual(loadSettings(env));
  });

  it("puts the Data directory and the log file under CALIBRE_MCP_DATA_DIR", () => {
    const { dataDir, log } = load();
    expect(dataDir.root()).toBe(root);
    expect(log.snapshot().logFile).toContain(join(root, "logs"));
  });

  it("puts the models where CALIBRE_MCP_MODELS_DIR says, else in the Data directory", () => {
    expect(load().modelsDir).toBe(join(root, "models"));
    expect(load({ CALIBRE_MCP_MODELS_DIR: join(root, "elsewhere") }).modelsDir).toBe(join(root, "elsewhere"));
  });

  it("lets the Book text cache grow as far as CALIBRE_MCP_TEXT_CACHE_MB says, else to its default", () => {
    expect(load({ CALIBRE_MCP_TEXT_CACHE_MB: " 300 " }).textCacheBytes).toBe(314_572_800);
    expect(load({ CALIBRE_MCP_TEXT_CACHE_MB: "0" }).textCacheBytes).toBe(0);
    expect(load({ CALIBRE_MCP_TEXT_CACHE_MB: " " }).textCacheBytes).toBeUndefined();
    expect(load().textCacheBytes).toBeUndefined();
  });

  it.each(["2 GB", "-1", "1.5", "much"])("refuses CALIBRE_MCP_TEXT_CACHE_MB=%s", (value) => {
    expect(() => load({ CALIBRE_MCP_TEXT_CACHE_MB: value })).toThrow(
      `CALIBRE_MCP_TEXT_CACHE_MB must be a whole number of megabytes, got "${value}".`,
    );
  });

  it("gives a command as the built entry of this checkout (ADR-0067)", () => {
    const entry = join(import.meta.dirname, "..", "dist", "main.js");
    expect(load().command("models download")).toBe(`node "${entry}" models download`);
  });

  it("keeps the log file for every other run with a models folder of its own", () => {
    const { log } = load({ CALIBRE_MCP_MODELS_DIR: join(root, "elsewhere") });
    expect(log.snapshot().logFile).toContain(join(root, "logs"));
  });

  it("opens no log file for models download with a models folder of its own", () => {
    const env = { CALIBRE_MCP_DATA_DIR: root, CALIBRE_MCP_MODELS_DIR: join(root, "elsewhere") };
    const { log } = loadRuntime(env, undefined, { downloadsModels: true });
    expect([log.snapshot().logFile, readdirSync(root)]).toEqual([null, []]);
  });

  it("keeps the log file for models download into the Data directory", () => {
    const env = { CALIBRE_MCP_DATA_DIR: root, CALIBRE_MCP_MODELS_DIR: " " };
    const { log } = loadRuntime(env, undefined, { downloadsModels: true });
    expect(log.snapshot().logFile).toContain(join(root, "logs"));
  });

  it("filters the Server log by CALIBRE_MCP_LOG_LEVEL", () => {
    const written = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { log } = load({ CALIBRE_MCP_LOG_LEVEL: "error" });
    log.warn("filtered out");
    log.error("kept");
    expect(written.mock.calls.map(([line]) => String(line))).toEqual([expect.stringContaining('"msg":"kept"')]);
  });

  it("signs with CALIBRE_MCP_SECRET, so no key file is made", () => {
    const signature = load({ CALIBRE_MCP_SECRET: "shared" }).signer.sign("payload");
    expect(load({ CALIBRE_MCP_SECRET: "shared" }).signer.verify("payload", signature)).toBe(true);
    expect(readdirSync(root)).not.toContain("signer.key");
  });

  it("keeps the key in the Data directory, so a second process verifies what the first signed (#34)", () => {
    const signature = load().signer.sign("payload");
    expect(load().signer.verify("payload", signature)).toBe(true);
    expect(readdirSync(root)).toContain("signer.key");
  });

  it("looks the converters up on the PATH it is given", () => {
    const pdftotext = join(root, process.platform === "win32" ? "pdftotext.exe" : "pdftotext");
    writeFileSync(pdftotext, "");
    expect(load({ PATH: root }).converters.pdftotext).toBe(pdftotext);
  });

  // main.ts installs its uncaughtException handler here, so a bad value is a Server log record (ADR-0020)
  it("hands the log over before it refuses a value", () => {
    const handed: unknown[] = [];
    const env = { CALIBRE_MCP_DATA_DIR: root, CALIBRE_MCP_SERVER_URL: "ftp://calibre" };
    expect(() => loadRuntime(env, (log) => handed.push(log))).toThrow(
      /CALIBRE_MCP_SERVER_URL must be an http:\/\/ or https:\/\/ URL, got "ftp:\/\/calibre"/,
    );
    expect(handed).toHaveLength(1);
  });
});
