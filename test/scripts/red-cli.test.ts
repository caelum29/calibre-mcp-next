// `pnpm red` (#167) runs for real against a throwaway git repository with this repo's node_modules
// linked in, so vitest runs: the named tests against the merge-base's src/, and the base's totals.
// Every run must leave no worktree and no temp directory behind, and the checkout's status unchanged.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { ROOT, env as gitEnv, git, tempDir, write } from "../hooks/temp-repo.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/red.mjs");
const SLOW = 60_000;

// the child vitest must not take itself for one of this run's workers
const env = Object.fromEntries(Object.entries(gitEnv).filter(([name]) => !name.startsWith("VITEST")));

const passing = (expected: number) =>
  `import { expect, it } from "vitest";\nimport { a } from "../src/a.mjs";\nit("a", () => expect(a()).toBe(${expected}));\n`;
const PASSES = 'import { expect, it } from "vitest";\nit("b", () => expect(1).toBe(1));\n';
const SKIPPED = 'import { it } from "vitest";\nit.skip("s", () => {});\n';
// counts its runs in the file $RED_COUNTER names and fails on every other one, starting with the first
const FLAKY = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
const file = process.env.RED_COUNTER ?? "";
const n = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
writeFileSync(file, String(n + 1));
it("flaky", () => expect(n % 2).toBe(1));
`;
// writes the file $RED_MARK names once it runs, then waits long enough to be interrupted
const SLOW_TEST = `import { writeFileSync } from "node:fs";
import { it } from "vitest";
it("slow", async () => {
  writeFileSync(process.env.RED_MARK ?? "", "");
  await new Promise((resolve) => setTimeout(resolve, 30_000));
}, 60_000);
`;

function commitAll(root: string, message: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) write(root, path, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
}

/**
 * `main`: a() returns 1 and its test expects 1, next to a skipped test. The checked-out branch makes
 * a() return 2 and its test expect 2, and adds a test that passes either way. origin/main is main.
 */
function repo(base: Record<string, string> = {}): string {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  commitAll(root, "chore: start", {
    ".gitignore": "node_modules\n",
    "src/a.mjs": "export const a = () => 1;\n",
    "test/a.test.ts": passing(1),
    "test/skip.test.ts": SKIPPED,
    ...base,
  });
  git(root, "update-ref", "refs/remotes/origin/main", "main");
  git(root, "checkout", "-q", "-b", "feature");
  commitAll(root, "feat: a", {
    "src/a.mjs": "export const a = () => 2;\n",
    "test/a.test.ts": passing(2),
    "test/b.test.ts": PASSES,
  });
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  temps.set(root, tempDir());
  return root;
}

// each repository has its own TMPDIR, so the temp directories counted are only its runs'
const temps = new Map<string, string>();
const runEnv = (root: string, extra: NodeJS.ProcessEnv) => ({ ...env, TMPDIR: temps.get(root), ...extra });

function red(cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const run = spawnSync("node", [SCRIPT, ...args], { cwd, env: runEnv(cwd, extra), encoding: "utf8" });
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

const redDirs = (root: string) => readdirSync(temps.get(root) ?? "").filter((name) => name.startsWith("pnpm-red-"));

/** What a run must leave as it found it: the worktree list, the temp directories and the status. */
function state(root: string) {
  return {
    worktrees: git(root, "worktree", "list", "--porcelain").match(/^worktree /gm)?.length,
    temp: redDirs(root),
    status: git(root, "status", "--porcelain"),
  };
}

describe("pnpm red <files>", () => {
  it(
    "reports a test that fails on the base and passes on HEAD as failing on base, exit 0",
    () => {
      const root = repo();
      const before = state(root);
      const result = red(root, ["test/a.test.ts"]);
      expect([result.status, result.stdout.split("\n")]).toEqual([
        0,
        ["test/a.test.ts: fails on base", expect.stringMatching(/^red: every named file fails on base [0-9a-f]{7}$/)],
      ]);
      expect(state(root)).toEqual({ ...before, worktrees: 1 });
    },
    SLOW,
  );

  it(
    "reports a test that passes on both as passing on base, exit 1",
    () => {
      const root = repo();
      const before = state(root);
      const result = red(root, ["test/b.test.ts"]);
      expect([result.status, result.stdout.split("\n")[0]]).toEqual([1, "test/b.test.ts: passes on base"]);
      expect(state(root)).toEqual({ ...before, worktrees: 1 });
    },
    SLOW,
  );

  it(
    "runs the checkout's uncommitted tests and leaves its status unchanged",
    () => {
      const root = repo();
      write(root, "test/c.test.ts", passing(2));
      const before = state(root);
      const result = red(root, ["test/c.test.ts"]);
      expect([result.status, result.stdout.split("\n")[0]]).toEqual([0, "test/c.test.ts: fails on base"]);
      expect(state(root)).toEqual(before);
    },
    SLOW,
  );

  it(
    "exits 2 and cleans up when vitest crashes on the base",
    () => {
      const root = repo({ "vitest.config.mjs": 'throw new Error("config boom");\n' });
      const before = state(root);
      const result = red(root, ["test/a.test.ts"]);
      expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("config boom")]);
      expect(state(root)).toEqual({ ...before, worktrees: 1 });
    },
    SLOW,
  );

  it("exits 2 before making a worktree when a named file is not in the checkout", () => {
    const root = repo();
    const before = state(root);
    const result = red(root, ["test/nope.test.ts"]);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("test/nope.test.ts")]);
    expect(state(root)).toEqual(before);
  });

  it("exits 2 naming the git failure when there is no origin/main", () => {
    const root = repo();
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    const result = red(root, ["test/a.test.ts"]);
    expect([result.status, result.stderr]).toEqual([2, expect.stringMatching(/^red: git merge-base .* failed: /)]);
  });

  it("exits 2 with the usage when no file is named", () => {
    const result = red(repo(), []);
    expect([result.status, result.stderr.split("\n")[0]]).toEqual([
      2,
      "usage: pnpm red [--repeat <n>] <test files…> | pnpm red --count",
    ]);
  });

  it(
    "with --repeat, counts the runs each file failed in on the base",
    () => {
      const root = repo();
      write(root, "test/flaky.test.ts", FLAKY);
      const counter = join(tempDir(), "runs");
      const result = red(root, ["--repeat", "3", "test/a.test.ts", "test/flaky.test.ts"], { RED_COUNTER: counter });
      expect([result.status, result.stdout.split("\n").slice(0, 2)]).toEqual([
        1,
        ["test/a.test.ts: failed 3 of 3 runs on base", "test/flaky.test.ts: failed 2 of 3 runs on base"],
      ]);
    },
    SLOW,
  );

  it(
    "removes the worktree when interrupted",
    async () => {
      const root = repo();
      write(root, "test/slow.test.ts", SLOW_TEST);
      const before = state(root);
      const mark = join(tempDir(), "running");
      const child = spawn("node", [SCRIPT, "test/slow.test.ts"], { cwd: root, env: runEnv(root, { RED_MARK: mark }) });
      const exited = once(child, "exit");
      while (!existsSync(mark) && child.exitCode === null) await sleep(100);
      child.kill("SIGINT");
      expect((await exited)[0]).toBe(130);
      expect(state(root)).toEqual(before);
    },
    SLOW,
  );
});

describe("pnpm red --count", () => {
  it(
    "prints the base's own totals in one line, not the checkout's tests",
    () => {
      const result = red(repo(), ["--count"]);
      expect([result.status, result.stdout]).toEqual([
        0,
        expect.stringMatching(/^base [0-9a-f]{7}: 2 test files, 1 passed, 0 failed, 1 skipped$/),
      ]);
    },
    SLOW,
  );
});
