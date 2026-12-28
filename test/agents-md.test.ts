// The instruction files (root and layer AGENTS.md, docs/agents/) are read by agent sessions as if
// true at HEAD. A `pnpm <script>` they name that package.json does not have sends the agent to a
// command that fails (#57); a layer's AGENTS.md without its CLAUDE.md never loads (ADR-0022).
// Scans inline backticked spans only and takes the word after `pnpm` as the script name, so a form
// like `pnpm run x` or `pnpm -r x` needs PNPM_BUILT_INS widened (or the line reworded) when it first appears.
import { readdirSync, readFileSync } from "node:fs";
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

// A layer's AGENTS.md loads only through the CLAUDE.md beside it, because the root has a CLAUDE.md
// and Claude Code then reads no AGENTS.md on its own (ADR-0022).
function instructionFileProblems(files: ReadonlyMap<string, string>, scripts: readonly string[]): string[] {
  return [...files].flatMap(([path, text]) => [
    ...missingPnpmCommands(text, scripts).map(
      (command) =>
        `${path} names \`${command}\`, which is not a package.json script: add the script, or reword the line in plain words and link the issue that adds it`,
    ),
    ...missingClaudeMd(files, path),
  ]);
}

function missingClaudeMd(files: ReadonlyMap<string, string>, path: string): string[] {
  if (!path.endsWith("/AGENTS.md")) return [];
  const claudeMd = path.replace(/AGENTS\.md$/, "CLAUDE.md");
  return files.get(claudeMd)?.trim() === "@AGENTS.md"
    ? []
    : [
        `${path} has no CLAUDE.md beside it: add ${claudeMd} holding the one line \`@AGENTS.md\`, or Claude Code never loads it`,
      ];
}

describe("instructionFileProblems", () => {
  it("flags a nested AGENTS.md with no CLAUDE.md beside it", () => {
    const files = new Map([["src/tools/AGENTS.md", "# Tools layer"]]);
    expect(instructionFileProblems(files, [])).toEqual([
      "src/tools/AGENTS.md has no CLAUDE.md beside it: add src/tools/CLAUDE.md holding the one line `@AGENTS.md`, or Claude Code never loads it",
    ]);
  });

  it("flags a nested AGENTS.md that names a pnpm script package.json lacks", () => {
    const files = new Map([
      ["test/AGENTS.md", "re-record with `pnpm record:fixtures`"],
      ["test/CLAUDE.md", "@AGENTS.md\n"],
    ]);
    expect(instructionFileProblems(files, ["check"])).toEqual([
      "test/AGENTS.md names `pnpm record:fixtures`, which is not a package.json script: add the script, or reword the line in plain words and link the issue that adds it",
    ]);
  });

  it("allows a nested pair whose commands exist", () => {
    const files = new Map([
      ["src/domain/AGENTS.md", "run `pnpm port:check` and `pnpm install`"],
      ["src/domain/CLAUDE.md", "@AGENTS.md\n"],
    ]);
    expect(instructionFileProblems(files, ["port:check"])).toEqual([]);
  });
});

const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  ".claude",
  "assets",
  "dist",
  "coverage",
  "reports",
  ".stryker-tmp",
]);
const LAYERS = ["src/domain", "src/app", "src/tools", "src/adapters", "test"];

// Every instruction file an agent may load: the root AGENTS.md, each nested AGENTS.md / CLAUDE.md
// pair, and the docs/agents/ pages the root points at.
function instructionFiles(root: string, dir = ""): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : instructionFiles(root, path);
    const isInstructions = entry.name === "AGENTS.md" || entry.name === "CLAUDE.md";
    return isInstructions || (dir === "docs/agents" && entry.name.endsWith(".md")) ? [path] : [];
  });
}

describe("instruction files", () => {
  const ROOT = join(import.meta.dirname, "..");
  const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");
  const files = new Map(instructionFiles(ROOT).map((path) => [path, read(path)]));

  it("name only pnpm commands that package.json has, and every nested AGENTS.md has its CLAUDE.md", () => {
    const { scripts } = z.object({ scripts: z.record(z.string(), z.string()) }).parse(JSON.parse(read("package.json")));
    const problems = instructionFileProblems(files, Object.keys(scripts));
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("give each layer its own AGENTS.md (ADR-0022)", () => {
    const missing = LAYERS.filter((layer) => !files.has(`${layer}/AGENTS.md`));
    expect(missing, `add AGENTS.md and CLAUDE.md to: ${missing.join(", ")}`).toEqual([]);
  });
});

// Some docs/agents/ pages are a skill's generated template plus lines of ours. Rerunning the skill
// (/setup-matt-pocock-skills) overwrites the page and drops those lines without a diff anyone reads
// (#228), so each local line is listed here, and docs/agents/skills.md names the page.
const LOCAL_LINES: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "docs/agents/issue-tracker.md",
    [
      "- **Characterization criterion**: an acceptance criterion such as",
      "- **Old code**: a porting ticket lists",
      "- **Grilling on a map's topic**, also one started outside",
      "- **Search before you ask**: for each question that names",
    ],
  ],
]);

function localLineProblems(files: ReadonlyMap<string, string>): string[] {
  const skillsDoc = files.get("docs/agents/skills.md") ?? "";
  return [...LOCAL_LINES].flatMap(([path, lines]) => [
    ...lines
      .filter((line) => !(files.get(path) ?? "").includes(line))
      .map(
        (line) =>
          `${path} lost its local line "${line}…": the file is a locally extended copy of a skill's template, so a skill refresh must carry the local lines over. Restore the line from git history`,
      ),
    ...(skillsDoc.includes(path)
      ? []
      : [`docs/agents/skills.md does not name ${path} as locally extended: add a line saying so`]),
  ]);
}

describe("localLineProblems", () => {
  it("names the refresh rule when a locally extended page loses a local line", () => {
    const files = new Map([
      ["docs/agents/issue-tracker.md", "# Issue tracker: GitHub\n"],
      ["docs/agents/skills.md", "docs/agents/issue-tracker.md is locally extended"],
    ]);
    expect(localLineProblems(files)).toEqual([
      'docs/agents/issue-tracker.md lost its local line "- **Characterization criterion**: an acceptance criterion such as…": the file is a locally extended copy of a skill\'s template, so a skill refresh must carry the local lines over. Restore the line from git history',
      'docs/agents/issue-tracker.md lost its local line "- **Old code**: a porting ticket lists…": the file is a locally extended copy of a skill\'s template, so a skill refresh must carry the local lines over. Restore the line from git history',
      "docs/agents/issue-tracker.md lost its local line \"- **Grilling on a map's topic**, also one started outside…\": the file is a locally extended copy of a skill's template, so a skill refresh must carry the local lines over. Restore the line from git history",
      'docs/agents/issue-tracker.md lost its local line "- **Search before you ask**: for each question that names…": the file is a locally extended copy of a skill\'s template, so a skill refresh must carry the local lines over. Restore the line from git history',
    ]);
  });

  it("asks docs/agents/skills.md to name each locally extended page", () => {
    const files = new Map([
      [
        "docs/agents/issue-tracker.md",
        [
          "- **Characterization criterion**: an acceptance criterion such as x",
          "- **Old code**: a porting ticket lists y",
          "- **Grilling on a map's topic**, also one started outside z",
          "- **Search before you ask**: for each question that names z",
        ].join("\n"),
      ],
    ]);
    expect(localLineProblems(files)).toEqual([
      "docs/agents/skills.md does not name docs/agents/issue-tracker.md as locally extended: add a line saying so",
    ]);
  });
});

describe("locally extended docs/agents/ pages", () => {
  const ROOT = join(import.meta.dirname, "..");
  const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

  it("keep their local lines, and docs/agents/skills.md names them", () => {
    const paths = ["docs/agents/skills.md", ...LOCAL_LINES.keys()];
    const problems = localLineProblems(new Map(paths.map((path) => [path, read(path)])));
    expect(problems, problems.join("\n")).toEqual([]);
  });
});
