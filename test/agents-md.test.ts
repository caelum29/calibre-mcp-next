// AGENTS.md is read by every agent session as if it were true at HEAD. A `pnpm <script>` it names
// that package.json does not have sends the agent to a command that fails (#57).
// Scans inline backticked spans only and takes the word after `pnpm` as the script name, so a form
// like `pnpm run x` or `pnpm -r x` needs PNPM_BUILT_INS widened (or the line reworded) when it first appears.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

// pnpm's own commands, which AGENTS.md may name without a package.json script.
const PNPM_BUILT_INS = new Set(["install", "exec", "dlx", "add"]);

function missingPnpmCommands(markdown: string, scripts: readonly string[]): string[] {
  const commands = [...markdown.matchAll(/`(pnpm [^`]+)`/g)].map((match) => match[1] ?? "");
  return commands.filter((command) => {
    const name = command.split(" ")[1] ?? "";
    return !PNPM_BUILT_INS.has(name) && !scripts.includes(name);
  });
}

describe("missingPnpmCommands", () => {
  it("reports a backticked pnpm command with no package.json script", () => {
    expect(missingPnpmCommands("run `pnpm mutate` before a PR", ["check"])).toEqual(["pnpm mutate"]);
  });

  it("accepts a command whose script exists", () => {
    expect(missingPnpmCommands("`pnpm check` (format, lint)", ["check"])).toEqual([]);
  });

  it("accepts pnpm built-ins, which are not package.json scripts", () => {
    expect(missingPnpmCommands("`pnpm install` · `pnpm exec tsc` · `pnpm dlx x` · `pnpm add y`", [])).toEqual([]);
  });

  it("does not collect prose that mentions pnpm outside a backticked command", () => {
    expect(missingPnpmCommands("`mise install` (Node and pnpm from `mise.toml`)", [])).toEqual([]);
  });
});

describe("AGENTS.md", () => {
  const ROOT = join(import.meta.dirname, "..");
  const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

  it("names only pnpm commands that package.json has", () => {
    const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read("package.json")));
    const missing = missingPnpmCommands(read("AGENTS.md"), Object.keys(scripts));
    const message = missing
      .map(
        (command) =>
          `\`${command}\` is not a package.json script: add the script, or reword the line in plain words and link the issue that adds it`,
      )
      .join("\n");
    expect(missing, message).toEqual([]);
  });
});
