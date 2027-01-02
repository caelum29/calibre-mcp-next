// `index build` as a process (#994). The real entry where no model is needed; a run that embeds starts from
// test/fakes/index-build-entry.ts, with the hash embedder. Each way to stop it leaves no converter; only a
// second signal leaves the claim, which counts as abandoned after a minute.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEST_TIMEOUT_ENV, e2eTestTimeout } from "../../scripts/lib/test-timeout.mjs";
import { quickConverter, startBuildCalibre, type BuildCalibreOptions } from "../fakes/build-calibre.js";
import type { ReplayServer } from "../fakes/replay-server.js";
import { allGone, killStartedConverters, slowConverter } from "../fakes/slow-converter.js";

const ROOT = join(import.meta.dirname, "..", "..");
const REAL_ENTRY = join(ROOT, "src", "main.ts");
// a URL, so that knip sees what the process starts
const HASH_ENTRY = fileURLToPath(new URL("../fakes/index-build-entry.ts", import.meta.url));
const E2E_OPTIONS = { timeout: e2eTestTimeout(process.env[TEST_TIMEOUT_ENV]) };

let temp: string;
let calibre: ReplayServer;
const children: ChildProcess[] = [];

beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), "cmcp-e2e-build-"));
});
afterEach(async () => {
  // a build that failed to exit must not outlive its test
  for (const child of children.splice(0)) child.kill("SIGKILL");
  await calibre.close();
  rmSync(temp, { recursive: true, force: true });
});
afterAll(killStartedConverters);

/** Resolves once the Content Server was asked for a target like this; a process takes seconds to start on a busy Mac. */
const asked = (pattern: RegExp) =>
  expect.poll(() => calibre.requests.some(({ target }) => pattern.test(target)), { timeout: 30_000 }).toBe(true);

const serve = async (options: Partial<BuildCalibreOptions> = {}) => {
  calibre = await startBuildCalibre({ found: { "": [9, 7, 4] }, ...options });
};

interface Ended {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface Build {
  child: ChildProcess;
  ended: Promise<Ended>;
  /** Resolves once stderr holds `text`. */
  wrote(text: string): Promise<void>;
}

function start(entry: string, flags: string[] = []): Build {
  const child = spawn(process.execPath, ["--import", "tsx", entry, "index", "build", ...flags], {
    cwd: ROOT,
    env: {
      ...process.env,
      PATH: `${join(temp, "bin")}${delimiter}${process.env["PATH"] ?? ""}`,
      CALIBRE_MCP_SERVER_URL: calibre.url,
      CALIBRE_MCP_DATA_DIR: join(temp, "data"),
      CALIBRE_MCP_MODELS_DIR: join(temp, "models"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let stdout = "";
  let stderr = "";
  let onText: (() => void) | undefined;
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
    onText?.();
  });
  return {
    child,
    ended: new Promise((resolve) => {
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    }),
    wrote: (text) =>
      new Promise((resolve) => {
        onText = () => {
          if (stderr.includes(text)) resolve();
        };
        onText();
      }),
  };
}

const run = (entry: string, flags?: string[]) => start(entry, flags).ended;

describe.skipIf(process.platform === "win32")("index build, the real entry", () => {
  it("refuses without the models and names the whole command that downloads them", E2E_OPTIONS, async () => {
    await serve();
    const { code, stdout, stderr } = await run(REAL_ENTRY);
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    for (const said of [calibre.url, join(temp, "data"), join(temp, "models")]) expect(stderr).toContain(said);
    expect(stderr).toContain(`node "${join(ROOT, "dist", "main.js")}" models download`);
    expect(existsSync(join(temp, "data", "library-indexes"))).toBe(false);
  });

  it("refuses without --library when several Libraries are served", E2E_OPTIONS, async () => {
    await serve({ libraries: ["novels", "manuals"] });
    const { code, stdout, stderr } = await run(REAL_ENTRY);
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toContain("name one with --library. Library IDs: novels, manuals.");
  });

  it.each([
    [["--all"], "index build takes no --all."],
    [["--library"], "--library needs a value."],
    [["--again"], "--again makes the Books of a Selection again"],
  ])("refuses %j", E2E_OPTIONS, async (flags, said) => {
    await serve();
    const { code, stdout, stderr } = await run(REAL_ENTRY, flags);
    expect({ code, stdout }).toEqual({ code: 1, stdout: "" });
    expect(stderr).toContain(said);
  });
});

describe.skipIf(process.platform === "win32")("index build, a run", () => {
  it("indexes the Library, writes nothing to stdout and ends with 0", E2E_OPTIONS, async () => {
    await serve();
    quickConverter(join(temp, "bin"));
    const { code, stdout, stderr } = await run(HASH_ENTRY);
    expect({ code, stdout }).toEqual({ code: 0, stdout: "" });
    expect(stderr).toContain("3 Books added, 0 skipped, 0 remaining.");
    const [log = ""] = readdirSync(join(temp, "data", "logs")).filter((name) => name.endsWith(".jsonl"));
    expect(readFileSync(join(temp, "data", "logs", log), "utf8")).toContain('"msg":"index run ended"');
  });

  it("keeps the finished Books on Ctrl-C and goes on with the rest the next time", E2E_OPTIONS, async () => {
    let isHeld = true;
    // the download of the second Book never ends, until the stop cancels it
    await serve({ intercept: (target) => (isHeld && /^\/get\/epub\/7\//i.test(target) ? { hold: true } : undefined) });
    quickConverter(join(temp, "bin"));
    const first = start(HASH_ENTRY);
    await first.wrote("1 of 3: Book 9");
    await asked(/^\/get\/epub\/7\//i);
    first.child.kill("SIGINT");
    const stopped = await first.ended;
    expect({ code: stopped.code, stdout: stopped.stdout }).toEqual({ code: 130, stdout: "" });
    expect(stopped.stderr).toContain("1 Book added, 0 skipped, 2 remaining.");

    isHeld = false;
    // at once: the claim of the first run is free, or this one would be refused
    const second = await run(HASH_ENTRY);
    expect(second.code).toBe(0);
    expect(second.stderr).toContain("2 Books to index, 1 already in the Index.");
    expect(second.stderr).toContain("2 Books added, 0 skipped, 0 remaining.");
  });

  it("ends at once on a second Ctrl-C while the first one waits", E2E_OPTIONS, async () => {
    // the record of a Book is not cancelled: Calibre answers it in a moment, or it runs out of time
    await serve({ intercept: (target) => (target.startsWith("/ajax/book/") ? { hold: true } : undefined) });
    const { child, ended } = start(HASH_ENTRY);
    await asked(/^\/ajax\/book\//);
    child.kill("SIGINT");
    const waits = await Promise.race([ended.then(() => false), sleep(500, true)]);
    expect(waits).toBe(true);
    child.kill("SIGINT");
    await expect(ended).resolves.toMatchObject({ code: 130, stdout: "" });
  });

  it.each([
    { how: "Ctrl-C", signals: ["SIGINT"], code: 130 },
    { how: "a second Ctrl-C", signals: ["SIGINT", "SIGINT"], code: 130 },
    { how: "SIGTERM", signals: ["SIGTERM"], code: 143 },
    { how: "a closed terminal", signals: ["SIGHUP"], code: 129 },
  ] as const)("leaves no converter after $how during a conversion", E2E_OPTIONS, async ({ how, signals, code }) => {
    await serve();
    const ebookConvert = slowConverter(join(temp, "bin"), "ebook-convert");
    const { child, ended } = start(HASH_ENTRY);
    const pids = await ebookConvert.started(30_000);
    // the terminal is gone before the signal comes
    if (how === "a closed terminal") child.stderr?.destroy();
    const stoppedAt = Date.now();
    for (const signal of signals) child.kill(signal);
    await expect(ended).resolves.toMatchObject({ code });
    expect(Date.now() - stoppedAt).toBeLessThan(5000);
    expect(await allGone([pids.converter, pids.worker])).toBe(true);
  });
});
