// The `test (24)` CI job's slow-test check end to end (#366): the reporter on a tiny real Vitest run
// writes each test's time and effective timeout, and `scripts/slow-tests.mjs` reads that file.
import { spawnSync } from "node:child_process";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { ROOT, read, tempDir, write } from "../hooks/temp-repo.js";

const CLI = join(ROOT, "scripts/slow-tests.mjs");
const REPORTER = join(ROOT, "scripts/test-durations-reporter.mjs");
const REPORT = "reports/test-durations.json";
// spawning Vitest takes seconds; the check this ticket adds holds this test to half of it
const SPAWN = 30_000;

// CI forces Vitest's colours, which would split the lines these tests read
const plain = (text: string) => stripVTControlCharacters(text).trim();

function slowTests(cwd: string) {
  const run = spawnSync("node", [CLI], { cwd, encoding: "utf8" });
  return { status: run.status, stdout: plain(run.stdout), stderr: plain(run.stderr) };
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

const CONFIG = 'export default { test: { include: ["*.spec.mjs"] } };\n';

/** Runs `spec` with the default and the durations reporter, as the CI step does; returns its directory. */
function vitestRun(spec = SPEC, config = CONFIG): string {
  const root = tempDir();
  // the spec imports vitest, which resolves through the repository's node_modules
  symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"));
  write(root, "a.spec.mjs", spec);
  write(root, "vitest.config.mjs", config);
  write(root, "src/never-run.mjs", "export const neverRun = () => 1;\n");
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
      const slow = expect.stringMatching(/^a\.spec\.mjs > suite > inside: \d+ ms, over half of its 2000 ms timeout$/);
      const lines = result.stdout.split("\n");
      // the first list, then the verdict on the second run names the same test
      expect([result.status, lines[1], lines.at(-2), lines.at(-1)]).toEqual([
        1,
        slow,
        "slow-tests: 1 of 1 slow tests took more than half of its timeout again on a second run:",
        slow,
      ]);
    },
    SPAWN,
  );
});

/** A spec whose one test sleeps 1100 of its 2000 ms the first time, then runs `later`. */
const slowFirst = (later = "") => `import { existsSync, writeFileSync } from "node:fs";
import { it } from "vitest";
const marker = new URL("ran", import.meta.url);
it("slow once", { timeout: 2000 }, async () => {
  if (existsSync(marker)) { ${later} return; }
  writeFileSync(marker, "");
  await new Promise((resolve) => setTimeout(resolve, 1100));
});
`;

const PASSED_SECOND = "slow-tests: 1 tests were slow once and within half of their timeout on a second run";

describe("scripts/slow-tests.mjs runs the slow tests' files once more (#805)", () => {
  it(
    "passes a test slow once and fast the second time, printing both lines",
    () => {
      const result = slowTests(vitestRun(slowFirst()));
      const lines = result.stdout.split("\n");
      expect([result.status, lines[1], lines.at(-1)]).toEqual([
        0,
        expect.stringMatching(/^a\.spec\.mjs > slow once: \d+ ms, over half of its 2000 ms timeout$/),
        PASSED_SECOND,
      ]);
    },
    SPAWN,
  );

  it(
    "collects coverage on the second run and fails it on no threshold",
    () => {
      const thresholds = "{ statements: 100, branches: 100, functions: 100, lines: 100 }";
      const coverage = `{ include: ["src/**/*.mjs"], thresholds: ${thresholds} }`;
      const config = `export default { test: { include: ["*.spec.mjs"], coverage: ${coverage} } };\n`;
      const result = slowTests(vitestRun(slowFirst(), config));
      expect([result.status, result.stdout]).toEqual([0, expect.stringContaining("Coverage enabled with v8")]);
    },
    SPAWN,
  );

  it(
    "exits 1 when a test fails on the second run",
    () => {
      const result = slowTests(vitestRun(slowFirst('throw new Error("second time");')));
      expect([result.status, result.stdout.split("\n").at(-1)]).toEqual([1, "slow-tests: the second run failed"]);
    },
    SPAWN,
  );

  it(
    "exits 2 when the second run writes no report, not reading the first run's",
    () => {
      const root = vitestRun(slowFirst());
      write(root, "vitest.config.mjs", "export default {\n");
      const result = slowTests(root);
      expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("the second run wrote no report")]);
    },
    SPAWN,
  );
});
