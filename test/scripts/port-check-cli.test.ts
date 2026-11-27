// `pnpm port:check` runs for real against throwaway git repositories: the old repository at a commit,
// given as a local path or a git URL, and the ported tests in the working tree or at a revision (#101).
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { write } from "./checkout.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/port-check.mjs");
const scratch: string[] = [];
afterEach(() => {
  // Tools that watch git repositories may still write into a fresh .git; removal retries until they stop.
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
}

/** A git repository holding `files`, committed; returns its path and the commit sha. */
function repo(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "port-check-")));
  scratch.push(root);
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git(root, "init", "-q");
  git(root, "add", ".");
  git(root, "commit", "-q", "--allow-empty", "-m", "files");
  return { root, sha: git(root, "rev-parse", "HEAD") };
}

function portCheck(cwd: string, ...args: string[]) {
  const run = spawnSync("node", [SCRIPT, ...args], { cwd, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

const OLD = {
  "test/domain/a.test.ts": 'expect(a("x")).toBe(1);\nexpect(a("y")).toBe(2);\n',
  "test/domain/b.test.ts": "expect(b()).toEqual([]);\n",
};

describe("pnpm port:check", () => {
  it("passes when every old assertion of a mapped directory is in the ported tests", () => {
    const old = repo(OLD);
    const ported = repo({
      "test/domain/a.test.ts": "expect(a('x')).toBe(1);\nexpect(a('y')).toBe(2);\n",
      "test/domain/b.test.ts": 'import { b } from "../../src/b.js";\nexpect(b()).toEqual([]);\n',
    });
    expect(portCheck(ported.root, "--old", `${old.root}@${old.sha}`, "test/domain")).toEqual({
      status: 0,
      stdout: `port:check: all 3 old assertions are in the ported tests (old ${old.sha.slice(0, 7)})`,
      stderr: "",
    });
  });

  it("fails and prints each old assertion the ported tests changed or dropped", () => {
    const old = repo(OLD);
    const ported = repo({ "test/new/a.test.ts": 'expect(a("x")).toBe(1);\nexpect(a("y")).toBe(3);\n' });
    const result = portCheck(ported.root, "--old", `${old.root}@${old.sha}`, "test/domain=test/new");
    expect(result).toEqual({
      status: 1,
      stdout: [
        'test/domain/a.test.ts:2  expect(a("y")).toBe(2)',
        "test/domain/b.test.ts:1  expect(b()).toEqual([])",
        `port:check: 2 of 3 old assertions are missing from the ported tests (old ${old.sha.slice(0, 7)})`,
      ].join("\n"),
      stderr: "",
    });
  });

  it("reads the old repository from a git URL, and a single old file mapped to a new one", () => {
    const old = repo(OLD);
    const ported = repo({ "test/b-ported.test.ts": "expect(b()).toEqual([]);\n" });
    const args = ["--old", `file://${old.root}@${old.sha}`, "test/domain/b.test.ts=test/b-ported.test.ts"];
    expect(portCheck(ported.root, ...args).status).toBe(0);
  });

  it("reads the ported tests at the revision --new names, not the working tree", () => {
    const old = repo(OLD);
    const ported = repo({ "test/domain/b.test.ts": "expect(b()).toEqual([]);\n" });
    write(ported.root, "test/domain/b.test.ts", "expect(b()).toEqual([1]);\n");
    const args = ["--old", `${old.root}@${old.sha}`, "--new", ported.sha, "test/domain/b.test.ts"];
    expect(portCheck(ported.root, ...args).status).toBe(0);
  });

  it("exits 2 with the usage when --old or a mapping is missing", () => {
    const ported = repo({});
    const result = portCheck(ported.root, "test/domain");
    expect([result.status, result.stderr.split("\n")[0]]).toEqual([
      2,
      "usage: pnpm port:check --old <path-or-git-url>@<sha> [--new <rev>] <old-path>[=<new-path>] …",
    ]);
  });

  it("exits 2 naming an old path that has no test files at that commit", () => {
    const old = repo(OLD);
    const ported = repo({});
    const result = portCheck(ported.root, "--old", `${old.root}@${old.sha}`, "test/nowhere");
    expect([result.status, result.stderr]).toEqual([
      2,
      `port:check: no test files at test/nowhere in the old repository at ${old.sha.slice(0, 7)}`,
    ]);
  });
});
