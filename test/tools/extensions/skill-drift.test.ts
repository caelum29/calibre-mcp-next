// Keeps skills/calibre/ from drifting away from the tools (#742, ADR-0013): every tool it names is
// registered, its frontmatter is valid, its links stay inside the folder and SKILL.md stays short.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectStdio, fakeSettings } from "../../helpers.js";

const SKILL_DIR = join(import.meta.dirname, "../../../skills/calibre");
const MAX_SKILL_LINES = 80;
const WORKFLOWS = [
  "references/change-metadata.md",
  "references/duplicates.md",
  "references/find-a-topic.md",
  "references/fix-a-record.md",
  "references/import.md",
  "references/tidy-a-category.md",
];

// inline `[x](target)`, reference definitions `[x]: target` and `<scheme:…>` autolinks
const LINKS = /\]\(\s*<?([^)\s>]+)|^\s*\[[^\]]+\]:\s*<?([^\s>]+)|<([a-z][a-z0-9+.-]+:[^\s>]+)>/gim;

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => statSync(join(dir, path)).isFile())
    .toSorted();

const linksIn = (text: string): string[] =>
  [...text.matchAll(LINKS)].map((match) => match[1] ?? match[2] ?? match[3] ?? "");

/** The file a link of `file` points to, as a path inside the skill folder, or why it is refused. */
function targetOf(dir: string, file: string, link: string): { path: string } | { problem: string } {
  const path = link.split("#")[0] ?? "";
  const refuse = (why: string) => ({
    problem: `${file}: link ${link} ${why}; link a file of the folder by its relative path`,
  });
  if (/^[a-z][a-z0-9+.-]*:/i.test(link)) return refuse("is a URL");
  if (path.startsWith("/")) return refuse("is absolute");
  const inside = path === "" ? file : relative(dir, resolve(dir, dirname(file), path));
  if (inside.startsWith("..")) return refuse("points outside the folder");
  return { path: inside };
}

function toolProblems(file: string, text: string, tools: ReadonlySet<string>): string[] {
  return (text.match(/calibre_[a-z0-9_]+/g) ?? [])
    .filter((name) => !tools.has(name))
    .map((name) => `${file}: ${name} is not a registered tool; use a name from tools/list or remove it`);
}

function linkProblems(dir: string, file: string, text: string): string[] {
  return linksIn(text).flatMap((link) => {
    const target = targetOf(dir, file, link);
    if ("problem" in target) return [target.problem];
    if (existsSync(join(dir, target.path))) return [];
    return [`${file}: link ${link} has no target; add the file or fix the link`];
  });
}

function skillMdProblems(dir: string, files: string[]): string[] {
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
  const field = (key: string): string =>
    new RegExp(`^${key}:[ \\t]*(.*)$`, "m")
      .exec(frontmatter)?.[1]
      ?.replaceAll(/^["']|["']$/g, "")
      .trim() ?? "";
  const linked = new Set(
    linksIn(text).flatMap((link) => {
      const target = targetOf(dir, "SKILL.md", link);
      return "path" in target ? [target.path] : [];
    }),
  );
  const lines = text.trimEnd().split("\n").length;
  return [
    ...(field("name") === basename(dir) ? [] : [`SKILL.md: set the frontmatter name to ${basename(dir)}`]),
    ...(field("description") === "" ? ["SKILL.md: add a one-line frontmatter description"] : []),
    ...(lines > MAX_SKILL_LINES
      ? [`SKILL.md: ${lines} lines, over ${MAX_SKILL_LINES}; move detail into a references/ file`]
      : []),
    ...files.flatMap((file) =>
      file.startsWith("references/") && !linked.has(file)
        ? [`${file}: not linked from SKILL.md; link it there or delete it`]
        : [],
    ),
  ];
}

/** Every way the skill folder at `dir` has drifted, each message naming the fix. */
function skillProblems(dir: string, tools: ReadonlySet<string>): string[] {
  const files = filesIn(dir);
  return [
    ...skillMdProblems(dir, files),
    ...files.flatMap((file) => {
      const text = readFileSync(join(dir, file), "utf8");
      return [...toolProblems(file, text, tools), ...linkProblems(dir, file, text)];
    }),
  ];
}

let tools: ReadonlySet<string> = new Set();
const temps: string[] = [];

beforeAll(async () => {
  // writes on, so the Write tools are registered too
  const connected = await connectStdio({ pin: "2026-07-28" }, [], {
    settings: { ...fakeSettings, writeEnabled: true },
  });
  tools = new Set((await connected.client.listTools()).tools.map((tool) => tool.name));
  await connected.close();
});
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const GOOD = "---\nname: calibre\ndescription: A test skill.\n---\n\n[Find](references/find.md) calibre_status\n";

/** A temp `calibre/` folder: a sound skill, with `files` (path → text) written over it. */
function skillFolder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "skill-drift-"));
  temps.push(root);
  const dir = join(root, "calibre");
  for (const [path, text] of Object.entries({ "SKILL.md": GOOD, "references/find.md": "Find.\n", ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const withSkill = (from: string, to: string): Record<string, string> => ({ "SKILL.md": GOOD.replace(from, to) });
const withLink = (link: string): Record<string, string> => ({ "references/find.md": `[x](${link})\n` });

describe("the shipped calibre skill", () => {
  it("has not drifted from the tools", () => {
    expect(skillProblems(SKILL_DIR, tools)).toEqual([]);
  });

  it("has one reference file per workflow", () => {
    expect(filesIn(SKILL_DIR)).toEqual(["SKILL.md", ...WORKFLOWS]);
  });

  it("still passes as a copy, so a failure below is the rule's own", () => {
    const root = mkdtempSync(join(tmpdir(), "skill-drift-"));
    temps.push(root);
    cpSync(SKILL_DIR, join(root, "calibre"), { recursive: true });
    expect(skillProblems(join(root, "calibre"), tools)).toEqual([]);
  });
});

describe("the drift check", () => {
  it("passes a sound folder", () => {
    expect(skillProblems(skillFolder({}), tools)).toEqual([]);
  });

  it.each([
    {
      rule: "an unregistered tool name",
      files: { "references/find.md": "Call calibre_lookup_metadata.\n" },
      problem: "references/find.md: calibre_lookup_metadata is not a registered tool",
    },
    {
      rule: "another frontmatter name",
      files: withSkill("name: calibre", "name: other"),
      problem: "SKILL.md: set the frontmatter name to calibre",
    },
    {
      rule: "no description",
      files: withSkill("description: A test skill.\n", ""),
      problem: "SKILL.md: add a one-line frontmatter description",
    },
    {
      rule: "an empty description",
      files: withSkill("A test skill.", '""'),
      problem: "SKILL.md: add a one-line frontmatter description",
    },
    { rule: "a URL link", files: withLink("https://example.com/a.md"), problem: "is a URL" },
    { rule: "an absolute link", files: withLink("/etc/hosts"), problem: "is absolute" },
    { rule: "a link out of the folder", files: withLink("../../outside.md"), problem: "points outside the folder" },
    { rule: "a link to no file", files: withLink("missing.md"), problem: "link missing.md has no target" },
    {
      rule: "an unlinked reference",
      files: { "references/extra.md": "Extra.\n" },
      problem: "references/extra.md: not linked from SKILL.md",
    },
    {
      rule: "a SKILL.md over 80 lines",
      files: { "SKILL.md": GOOD + "line\n".repeat(80) },
      problem: "SKILL.md: 86 lines, over 80",
    },
  ])("fails on $rule and names the fix", ({ files, problem }) => {
    expect(skillProblems(skillFolder(files), tools)).toEqual([expect.stringContaining(problem)]);
  });
});
