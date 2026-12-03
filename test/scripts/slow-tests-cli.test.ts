// The `test (24)` CI job's slow-test check end to end (#366): the reporter on a tiny real Vitest run
// writes each test's time and effective timeout, and `scripts/slow-tests.mjs` reads that file.
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, read, tempDir, write } from "../hooks/temp-repo.js";

const CLI = join(ROOT, "scripts/slow-tests.mjs");
const REPORTER = join(ROOT, "scripts/test-durations-reporter.mjs");
const REPORT = "reports/test-durations.json";
// spawning Vitest takes seconds; the check this ticket adds holds this test to half of it
const SPAWN = 30_000;

function slowTests(cwd: string) {
  const run = spawnSync("node", [CLI], { cwd, encoding: "utf8" });
  return { status: run.status, stdout: run.stdout.trim(), stderr: run.stderr.trim() };
}

/** A directory holding `reports/test-durations.json` with these records. */
function withReport(records: object[]): string {
  const root = tempDir();
  write(root, REPORT, JSON.stringify(records));
  return root;
}

describe("scripts/slow-tests.mjs (#366)", () => {
  it("exits 1 naming a test on the default timeout that took 2600 ms", () => {
    const root = withReport([
      { file: "test/a.test.ts", name: "fast", durationMs: 4, timeoutMs: 5000 },
      { file: "test/tools/b.test.ts", name: "update > at the cap", durationMs: 2600, timeoutMs: 5000 },
    ]);
    const result = slowTests(root);
    expect([result.status, result.stdout.split("\n")[1]]).toEqual([
      1,
      "test/tools/b.test.ts > update > at the cap: 2600 ms, over half of its 5000 ms timeout",
    ]);
  });

  it("exits 0 with its summary line on a test with its own 20 s timeout that took 6000 ms", () => {
    const root = withReport([
      { file: "test/hooks/g.test.ts", name: "gh is slow", durationMs: 6000, timeoutMs: 20_000 },
    ]);
    expect(slowTests(root)).toEqual({
      status: 0,
      stdout:
        "slow-tests: 1 tests checked, each within half of its timeout; nearest its limit: test/hooks/g.test.ts > gh is slow: 6000 ms of its 20000 ms timeout",
      stderr: "",
    });
  });

  it("exits 2 naming the file when the test step wrote no report", () => {
    const result = slowTests(tempDir());
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(REPORT)]);
  });
});

const SPEC = `import { describe, it } from "vitest";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
it("on the default", () => {});
it("with its own", { timeout: 20_000 }, () => {});
describe("suite", { timeout: 2000 }, () => {
  it("inside", async () => { await sleep(1100); });
  it.skip("skipped", () => {});
  it.todo("todo");
});
`;

/** Runs SPEC with the default and the durations reporter, as the CI step does; returns its directory. */
function vitestRun(): string {
  const root = tempDir();
  // the spec imports vitest, which resolves through the repository's node_modules
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  write(root, "a.spec.mjs", SPEC);
  write(root, "vitest.config.mjs", 'export default { test: { include: ["*.spec.mjs"] } };\n');
  const vitest = join(ROOT, "node_modules/vitest/vitest.mjs");
  const args = [vitest, "run", "--reporter=default", `--reporter=${REPORTER}`];
  spawnSync("node", args, { cwd: root, encoding: "utf8" });
  return root;
}

describe("scripts/test-durations-reporter.mjs on a real Vitest run (#366)", () => {
  it(
    "writes each finished test's effective timeout: the default, its own, its describe's",
    () => {
      const records: unknown = JSON.parse(read(vitestRun(), REPORT));
      expect(records).toEqual([
        expect.objectContaining({ file: "a.spec.mjs", name: "on the default", timeoutMs: 5000 }),
        expect.objectContaining({ name: "with its own", timeoutMs: 20_000 }),
        expect.objectContaining({ name: "suite > inside", timeoutMs: 2000 }),
      ]);
    },
    SPAWN,
  );

  it(
    "feeds the check, which fails the test that took over half of its describe's timeout",
    () => {
      const result = slowTests(vitestRun());
      expect([result.status, result.stdout.split("\n").slice(1)]).toEqual([
        1,
        [expect.stringMatching(/^a\.spec\.mjs > suite > inside: \d+ ms, over half of its 2000 ms timeout$/)],
      ]);
    },
    SPAWN,
  );
});
