// `pnpm worktree:setup` installs when the lockfile changed, not only when node_modules is missing
// (#78). The script runs for real in a temp checkout, with a stand-in pnpm that records its calls.
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkout, write } from "./checkout.js";

const SCRIPTS = join(import.meta.dirname, "../../scripts");

function setup(wanted: string, installed: string) {
  const root = checkout(wanted, installed);
  cpSync(SCRIPTS, join(root, "scripts"), { recursive: true });
  write(root, "mise.toml", '[tools]\nnode = "24"\n');
  write(root, "bin/pnpm", '#!/bin/sh\necho "$@" >> "$(dirname "$0")/calls"\n');
  chmodSync(join(root, "bin/pnpm"), 0o755);
  const run = spawnSync("node", [join(root, "scripts", "worktree-setup.mjs")], {
    cwd: root,
    env: { ...process.env, PATH: `${join(root, "bin")}${delimiter}${process.env["PATH"] ?? ""}` },
    encoding: "utf8",
  });
  const calls = readFileSync(join(root, "bin/calls"), "utf8").trim().split("\n");
  return {
    status: run.status,
    report: run.stdout.split("\n")[0],
    installs: calls.filter((call) => call.startsWith("install")),
  };
}

describe("worktree setup", () => {
  it("installs the locked dependencies when the installed lockfile differs", () => {
    expect(setup("new\n", "old\n")).toEqual({
      status: 0,
      report: "dependencies: installed now",
      installs: ["install --frozen-lockfile"],
    });
  });

  it("skips the install when the lockfiles are equal", () => {
    expect(setup("same\n", "same\n")).toEqual({ status: 0, report: "dependencies: up to date", installs: [] });
  });
});
