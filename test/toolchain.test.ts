// The toolchain is pinned in three places with three readers: mise.toml (developers and agents),
// .nvmrc (CI's setup-node) and package.json "packageManager" (pnpm itself). This keeps them equal.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

function miseTool(name: string): string | undefined {
  return new RegExp(`^${name}\\s*=\\s*"([^"]+)"`, "m").exec(read("mise.toml"))?.[1];
}

describe("toolchain pins", () => {
  it("mise.toml pins the Node major that .nvmrc gives CI", () => {
    expect(miseTool("node"), "set [tools] node in mise.toml to the value in .nvmrc").toBe(read(".nvmrc").trim());
  });

  it('mise.toml pins the pnpm that package.json "packageManager" names', () => {
    const packageManager = /"packageManager":\s*"([^"]+)"/.exec(read("package.json"))?.[1];
    expect(`pnpm@${miseTool("pnpm")}`, 'set [tools] pnpm in mise.toml to the "packageManager" version').toBe(
      packageManager,
    );
  });
});

describe("pnpm settings", () => {
  it("installs a changed lockfile before any pnpm run or exec", () => {
    expect(read("pnpm-workspace.yaml"), "set `verifyDepsBeforeRun: install` in pnpm-workspace.yaml").toMatch(
      /^verifyDepsBeforeRun: install$/m,
    );
  });
});

// `pnpm mutate` prints its survivors from the JSON report, so Stryker's clear-text test list and
// per-mutant diffs were 870 to 3546 lines of noise in a session's context (retro 12, #247)
describe("stryker.config.json", () => {
  it("keeps the clear-text reporter to its score table", () => {
    const config: unknown = JSON.parse(read("stryker.config.json"));
    expect(
      typeof config === "object" && config !== null && "clearTextReporter" in config
        ? config.clearTextReporter
        : undefined,
      "set clearTextReporter to { allowColor: false, reportTests: false, reportMutants: false }: `pnpm mutate` prints the survivor summary from reports/mutation/mutation.json, so the test list and mutant diffs are noise",
    ).toEqual({ allowColor: false, reportTests: false, reportMutants: false });
  });
});
