// The Server log's daily file (#69, ADR-0020): the real JSON-lines adapter with a temp log directory
// and an injected clock. Cases carried over from the Old server's file sink (7 days kept, prune on
// rollover, one warning when the sink breaks) plus the README for agents.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createJsonlLog, SERVER_LOG_EVENTS } from "../../../src/adapters/log/jsonl-log.js";

const PREFIX = "[calibre-mcp] ";
const FIXED = new Date("2026-10-30T14:04:24.000Z");
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o700);
    rmSync(d, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const d = mkdtempSync(path.join(tmpdir(), "cmcp-log-"));
  dirs.push(d);
  return d;
}

function setup(logDir: string, clock = { now: FIXED }, logLevel: string | undefined = "debug") {
  const stderr: string[] = [];
  const log = createJsonlLog({
    write: (l) => void stderr.push(l),
    now: () => clock.now,
    pid: 7,
    home: "/Users/reader",
    logLevel,
    logDir,
  });
  return { log, stderr };
}

const jsonl = (dir: string): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .toSorted((a, b) => a.localeCompare(b));
const mode = (p: string): number => statSync(p).mode & 0o777;

describe("the daily log file", () => {
  it("creates logs/ (0700) and today's file (0600), holding the stderr lines without the prefix", () => {
    const logs = path.join(tempDir(), "logs");
    const { log, stderr } = setup(logs);
    log.log("ready", "Main");
    log.error("boom", undefined, "Main");
    const today = path.join(logs, "calibre-mcp-2026-10-30.jsonl");
    expect(readFileSync(today, "utf8")).toBe(stderr.map((l) => l.slice(PREFIX.length)).join(""));
    expect([mode(logs), mode(today)]).toEqual([0o700, 0o600]);
  });

  it("keeps exactly 7 days, today included", () => {
    const logs = tempDir();
    for (const d of ["2026-10-23", "2026-10-24", "2026-10-29"]) {
      writeFileSync(path.join(logs, `calibre-mcp-${d}.jsonl`), "{}\n");
    }
    setup(logs).log.log("a");
    expect(jsonl(logs)).toEqual([
      "calibre-mcp-2026-10-24.jsonl",
      "calibre-mcp-2026-10-29.jsonl",
      "calibre-mcp-2026-10-30.jsonl",
    ]);
  });

  it("opens the next day's file when the clock crosses midnight, and prunes again", () => {
    const logs = tempDir();
    const clock = { now: FIXED };
    const { log } = setup(logs, clock);
    log.log("day one");
    clock.now = new Date("2026-10-31T00:00:01.000Z");
    log.log("day two");
    clock.now = new Date("2026-11-06T00:00:01.000Z"); // 2026-10-30 is now 7 days back
    log.log("a week later");
    expect(jsonl(logs)).toEqual(["calibre-mcp-2026-10-31.jsonl", "calibre-mcp-2026-11-06.jsonl"]);
    expect(readFileSync(path.join(logs, "calibre-mcp-2026-10-31.jsonl"), "utf8")).toContain('"msg":"day two"');
  });

  it("makes an existing day file 0600 when it opens it", () => {
    const logs = tempDir();
    const today = path.join(logs, "calibre-mcp-2026-10-30.jsonl");
    writeFileSync(today, "", { mode: 0o644 });
    chmodSync(today, 0o644);
    setup(logs).log.log("a");
    expect(mode(today)).toBe(0o600);
  });

  it("leaves files that are not daily logs alone when it prunes", () => {
    const logs = tempDir();
    writeFileSync(path.join(logs, "notes.txt"), "mine");
    writeFileSync(path.join(logs, "calibre-mcp-2026-01-01.jsonl"), "{}\n");
    setup(logs).log.log("a");
    expect(new Set(readdirSync(logs))).toEqual(new Set(["README.md", "calibre-mcp-2026-10-30.jsonl", "notes.txt"]));
  });

  it("keeps the sink when an old file cannot be deleted", () => {
    // A directory under an old log name stands in for losing an unlink race to another process.
    const logs = tempDir();
    mkdirSync(path.join(logs, "calibre-mcp-2026-10-01.jsonl"));
    setup(logs).log.log("still logged");
    expect(readFileSync(path.join(logs, "calibre-mcp-2026-10-30.jsonl"), "utf8")).toContain("still logged");
  });

  it("drops info lines from the file too at CALIBRE_MCP_LOG_LEVEL=warn", () => {
    const logs = tempDir();
    const { log } = setup(logs, { now: FIXED }, "warn");
    log.log("dropped");
    log.warn("kept");
    const msgs = readFileSync(path.join(logs, "calibre-mcp-2026-10-30.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => String(JSON.parse(l).msg));
    expect(msgs).toEqual(["kept"]);
  });

  it("warns once on stderr and keeps writing stderr when the file sink breaks", () => {
    const logs = tempDir();
    chmodSync(logs, 0o500); // read-only: the README and the appends fail
    const { log, stderr } = setup(logs);
    log.log("one");
    log.log("two");
    expect(stderr.filter((l) => l.includes("log file sink disabled"))).toHaveLength(1);
    expect(stderr.filter((l) => l.includes('"msg":"two"'))).toHaveLength(1);
  });
});

describe("the broken-sink warning", () => {
  it("is written even at CALIBRE_MCP_LOG_LEVEL=error", () => {
    const logs = tempDir();
    chmodSync(logs, 0o500);
    const { log, stderr } = setup(logs, { now: FIXED }, "error");
    log.log("filtered out");
    expect(stderr.filter((l) => l.includes("log file sink disabled"))).toHaveLength(1);
  });
});

// #94 review: calibre_status shows the log file to the model; the home directory is written as ~ there too.
describe("the log file in the snapshot", () => {
  it("writes the home directory as ~, at a path boundary only", () => {
    const home = tempDir();
    const logs = path.join(home, "Library", "logs");
    const log = createJsonlLog({
      write: () => undefined,
      now: () => FIXED,
      pid: 7,
      home,
      logLevel: "debug",
      logDir: logs,
    });
    expect(log.snapshot().logFile).toBe("~/Library/logs/calibre-mcp-2026-10-30.jsonl");
    const sibling = `${home}x`;
    dirs.push(sibling);
    const other = createJsonlLog({
      write: () => undefined,
      now: () => FIXED,
      pid: 7,
      home,
      logLevel: "debug",
      logDir: sibling,
    });
    expect(other.snapshot().logFile).toBe(path.join(sibling, "calibre-mcp-2026-10-30.jsonl"));
  });
});

describe("the README for agents", () => {
  it("is rewritten on start, with every ServerLog event, and marks meta.args.query as untrusted", () => {
    const logs = tempDir();
    writeFileSync(path.join(logs, "README.md"), "stale");
    setup(logs);
    const readme = readFileSync(path.join(logs, "README.md"), "utf8");
    expect(Object.values(SERVER_LOG_EVENTS).filter((msg) => !readme.includes(`"${msg}"`))).toEqual([]);
    expect(readme).toMatch(/meta\.args\.query[^\n]*untrusted/);
    expect(mode(path.join(logs, "README.md"))).toBe(0o600);
  });

  it("names an event for every ServerLog method that writes a line", () => {
    const { log } = setup(tempDir());
    const nest = new Set(["log", "error", "warn", "debug", "verbose", "fatal"]);
    // withCall scopes lines and writes none; reads write none either.
    const silent = new Set(["withCall", "snapshot"]);
    const writers = Object.keys(log).filter((k) => !nest.has(k) && !silent.has(k));
    expect(writers.toSorted((a, b) => a.localeCompare(b))).toEqual(
      Object.keys(SERVER_LOG_EVENTS).toSorted((a, b) => a.localeCompare(b)),
    );
  });
});
