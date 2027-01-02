// `models download` as a process (#991): the real entry, with the local file server standing in for
// huggingface.co (test/fakes/hub-preload.mjs).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TIMEOUT_ENV, e2eTestTimeout } from "../../scripts/lib/test-timeout.mjs";
import { HUB_FILES, startHub, type Hub } from "../fakes/hub-server.js";

const ROOT = join(import.meta.dirname, "..", "..");
const PRELOAD = pathToFileURL(join(ROOT, "test", "fakes", "hub-preload.mjs")).href;
const E2E_OPTIONS = { timeout: e2eTestTimeout(process.env[TEST_TIMEOUT_ENV]) };
// the command a text of this server asks the user to run (ADR-0067)
const COMMAND = `node "${join(ROOT, "dist", "main.js")}" models download`;
const ALL_PATHS = HUB_FILES.map((f) => `/${f.repository}/resolve/0123456789abcdef0123456789abcdef01234567/${f.path}`);

let hub: Hub;
let temp: string;
let models: string;
let data: string;

beforeEach(async () => {
  hub = await startHub();
  temp = mkdtempSync(join(tmpdir(), "cmcp-models-"));
  models = join(temp, "models");
  data = join(temp, "data");
});
afterEach(async () => {
  await hub.close();
  rmSync(temp, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(args: string[], env: NodeJS.ProcessEnv = {}): Promise<Run> {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", "--import", PRELOAD, join(ROOT, "src", "main.ts"), ...args],
    {
      cwd: ROOT,
      env: {
        ...process.env,
        CALIBRE_MCP_DATA_DIR: data,
        CALIBRE_MCP_MODELS_DIR: models,
        CALIBRE_MCP_SERVER_URL: "http://127.0.0.1:9",
        CMCP_TEST_HUB: hub.url,
        CMCP_TEST_PINS: JSON.stringify(hub.pins),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  return new Promise((resolve) => {
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

const download = (env?: NodeJS.ProcessEnv): Promise<Run> => run(["models", "download"], env);

/** Every file under `folder`, as paths relative to it. */
const filesIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
        .toSorted()
    : [];

const ALL_FILES = ["acme/embedder/config.json", "acme/embedder/onnx/model.onnx", "acme/reranker/config.json"];

describe("models download", () => {
  it("downloads every file into the models folder and says that they are ready", E2E_OPTIONS, async () => {
    const { code, stdout, stderr } = await download();

    expect({ code, stdout }).toEqual({ code: 0, stdout: "" });
    expect(filesIn(models)).toEqual(ALL_FILES);
    for (const file of HUB_FILES) {
      expect(readFileSync(join(models, file.repository, file.path), "utf8")).toBe(file.content);
    }
    expect(hub.requests).toEqual(ALL_PATHS);
    expect(stderr).toContain("http://127.0.0.1:9");
    expect(stderr).toContain(data);
    expect(stderr).toContain(models);
    expect(stderr).toContain("acme/embedder");
    expect(stderr).toContain("acme/reranker");
    expect(stderr).toMatch(/ready/);
    // with CALIBRE_MCP_MODELS_DIR set nothing is written into the Data directory, not even a log
    expect(existsSync(data)).toBe(false);
  });

  it("puts the models into `models` in the Data directory by default", E2E_OPTIONS, async () => {
    const { code } = await download({ CALIBRE_MCP_MODELS_DIR: "" });

    expect(code).toBe(0);
    expect(filesIn(join(data, "models"))).toEqual(ALL_FILES);
  });

  it("keeps the log file when the models go into the Data directory", E2E_OPTIONS, async () => {
    await download({ CALIBRE_MCP_MODELS_DIR: "" });

    expect(existsSync(join(data, "logs"))).toBe(true);
  });

  it("keeps the log file for another command with a models folder of its own", E2E_OPTIONS, async () => {
    await run(["index", "build"]);

    expect(existsSync(join(data, "logs"))).toBe(true);
  });

  it("downloads nothing when everything is there and right", E2E_OPTIONS, async () => {
    await download();
    hub.requests.length = 0;

    const { code, stderr } = await download();

    expect({ code, requests: hub.requests }).toEqual({ code: 0, requests: [] });
    expect(stderr).toMatch(/nothing to download/);
  });

  it("never puts a file with a wrong checksum under its final name", E2E_OPTIONS, async () => {
    hub.faults.set("acme/embedder/onnx/model.onnx", "wrong");

    const { code, stdout, stderr } = await download();

    expect(code).not.toBe(0);
    expect(stdout).toBe("");
    expect(filesIn(models)).toEqual(["acme/embedder/config.json"]);
    expect(stderr).toContain(join(models, "acme/embedder/onnx/model.onnx"));
    expect(stderr).toContain(COMMAND);
  });

  it("goes on with the missing files after a connection cut half-way", E2E_OPTIONS, async () => {
    hub.faults.set("acme/embedder/onnx/model.onnx", "cut");
    const broken = await download();

    expect(broken.code).not.toBe(0);
    expect(filesIn(models)).toEqual(["acme/embedder/config.json"]);
    expect(broken.stderr).toContain(join(models, "acme/embedder/onnx/model.onnx"));
    expect(broken.stderr).toContain(COMMAND);

    hub.faults.clear();
    hub.requests.length = 0;
    const again = await download();

    expect(again.code).toBe(0);
    expect(filesIn(models)).toEqual(ALL_FILES);
    expect(hub.requests).toEqual(ALL_PATHS.slice(1));
  });

  it("replaces a wrong file that stands under a final name", E2E_OPTIONS, async () => {
    const broken = join(models, "acme/reranker/config.json");
    mkdirSync(dirname(broken), { recursive: true });
    writeFileSync(broken, "half");

    const { code, stderr } = await download();

    expect(code).toBe(0);
    expect(readFileSync(broken, "utf8")).toBe('{"model":"reranker"}');
    expect(stderr).toContain(broken);
  });

  it("asks for nothing when the disk has no room", E2E_OPTIONS, async () => {
    const huge = hub.pins.map((pin) => ({ ...pin, bytes: 1e15 }));

    const { code, stderr } = await download({ CMCP_TEST_PINS: JSON.stringify(huge) });

    expect(code).not.toBe(0);
    expect(hub.requests).toEqual([]);
    expect(stderr).toContain(models);
    expect(stderr).toContain(COMMAND);
  });

  it.each([[["models"]], [["index", "build"]], [["models", "download", "--force"]]])(
    "prints the two commands for %j and exits non-zero",
    E2E_OPTIONS,
    async (args) => {
      const { code, stdout, stderr } = await run(args);

      expect(code).not.toBe(0);
      expect(stdout).toBe("");
      expect(stderr).toContain(COMMAND);
      expect(stderr).toContain(`node "${join(ROOT, "dist", "main.js")}" index build`);
      expect(hub.requests).toEqual([]);
    },
  );
});
