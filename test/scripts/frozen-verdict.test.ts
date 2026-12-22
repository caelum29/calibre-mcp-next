// The frozen verdict (#724): whether a staged change to RED test lines may wait for Artem's decision
// until merge, or stops the session for it before the commit. Runs against throwaway git repositories.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { frozenVerdict } from "../../scripts/lib/frozen-verdict.mjs";
import { env, git, tempDir, write } from "../hooks/temp-repo.js";

const SCRIPT = join(import.meta.dirname, "../../scripts/frozen-verdict.mjs");
const FILE = "test/a.test.ts";
const RED_TEST = `import { expect, it } from "vitest";

const filler = "x".repeat(25_000);

it("adds", () => {
  expect(add(filler)).toEqual({
    totals: { added: 21 },
  });
  expect
    .soft(add(""))
    .toBe(0);
});
`;
const STOP = "frozen-verdict: stop: ask Artem before this commit (ADR-0014)";
const INSIDE = "[inside an expect(…) call]";

/** `main`, then a branch with `text` as the test file its RED commit adds. */
function repo(text = RED_TEST) {
  const root = tempDir();
  git(root, "init", "-q", "-b", "main");
  write(root, "README.md", "start\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "chore: start");
  git(root, "checkout", "-q", "-b", "feature");
  write(root, FILE, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "test(read): failing test for #7");
  return { root, red: git(root, "rev-parse", "HEAD").trim().slice(0, 7) };
}

/** The verdict on `text` staged over `root`'s test file. */
function staged(root: string, text: string) {
  write(root, FILE, text);
  git(root, "add", "-A");
  return frozenVerdict({ cwd: root, base: "main" });
}

/** RED_TEST with each `[from, to]` replaced. */
const edited = (...edits: [string, string][]) => edits.reduce((text, [from, to]) => text.replace(from, to), RED_TEST);

describe("frozenVerdict (#724)", () => {
  it("may wait for a changed line outside every expect call", () => {
    const { root, red } = repo();
    expect(staged(root, edited(["25_000", "2_500"]))).toEqual({
      code: 0,
      report: [
        `${FILE}:3 (RED ${red})  const filler = "x".repeat(25_000);`,
        "frozen-verdict: may wait: 1 RED test line changed or removed, none inside an expect(…) call",
      ].join("\n"),
    });
  });

  it("stops for a changed line inside a multi-line expect call", () => {
    const { root, red } = repo();
    expect(staged(root, edited(["added: 21", "added: 22"]))).toEqual({
      code: 1,
      report: [`${FILE}:7 (RED ${red})  totals: { added: 21 },  ${INSIDE}`, STOP].join("\n"),
    });
  });

  it.each<[string, [string, string][], string]>([
    ["a removed expect line", [["  expect(add(filler)).toEqual({\n", "  check({\n"]], INSIDE],
    ["a changed last matcher of expect.soft", [[".toBe(0)", ".toBe(1)"]], `.toBe(0);  ${INSIDE}`],
    ["a removed expect chain", [['  expect\n    .soft(add(""))\n    .toBe(0);\n', ""]], INSIDE],
    [
      "`it` changed to `it.skip`",
      [['it("adds"', 'it.skip("adds"']],
      `${FILE}:5  it.skip("adds", () => {  [adds .skip]`,
    ],
    ["`it` changed to `it.only`", [['it("adds"', 'it.only("adds"']], "[adds .only]"],
    ["an added todo", [["25_000);\n", '25_000);\nit.todo("later");\n']], "[adds .todo]"],
    [
      "a skipped suite around the RED test",
      [
        ['it("adds"', 'describe.skip("off", () => {\nit("adds"'],
        [".toBe(0);\n});\n", ".toBe(0);\n});\n});\n"],
      ],
      "[adds .skip]",
    ],
    [
      "one waiting and one stopping line",
      [
        ["25_000", "2_500"],
        ["added: 21", "added: 22"],
      ],
      INSIDE,
    ],
    ["a staged file that does not parse", [["25_000);", "25_000;"]], `${FILE}  [does not parse]`],
  ])("stops for %s", (_label, edits, reason) => {
    const { code, report } = staged(repo().root, edited(...edits));
    expect([code, report.split("\n").at(-1)]).toEqual([1, STOP]);
    expect(report).toContain(reason);
  });

  it("stops when the same line is both inside and outside an expect call, as either may be the changed one", () => {
    // the check counts copies, so it reports the second one as missing whichever of the two changed
    const shared = 'it("a", () => {\n  expect(a()).toEqual({\n    id: 1,\n  });\n});\nconst b = {\n    id: 1,\n};\n';
    const { code, report } = staged(repo(shared).root, shared.replace("id: 1,", "id: 2,"));
    expect(code).toBe(1);
    expect(report).toContain(INSIDE);
  });

  it.each<[string, [string, string][], string]>([
    ["a removed line that leaves the file unparsable", [['it("adds", () => {\n', ""]], "[does not parse]"],
    ['`it` changed to `it["skip"]`', [['it("adds"', 'it["skip"]("adds"']], "[adds .skip]"],
  ])("stops for %s", (_label, edits, reason) => {
    const { code, report } = staged(repo().root, edited(...edits));
    expect(code).toBe(1);
    expect(report).toContain(reason);
  });

  it("stops for a changed line inside the test context's expect", () => {
    const own = 'it("a", (ctx) => {\n  ctx.expect(a()).toEqual({\n    id: 1,\n  });\n});\n';
    const { code, report } = staged(repo(own).root, own.replace("id: 1,", "id: 2,"));
    expect(code).toBe(1);
    expect(report).toContain(INSIDE);
  });

  it("may wait for a changed import of expect", () => {
    expect(staged(repo().root, edited(["{ expect, it }", "{ describe, expect, it }"])).code).toBe(0);
  });

  it("may wait for a changed line below the last expect call", () => {
    const below = `${RED_TEST}const after = 1;\n`;
    expect(staged(repo(below).root, below.replace("after = 1", "after = 2")).code).toBe(0);
  });

  it("may wait when a test the change leaves alone is already skipped", () => {
    const skipped = `${RED_TEST}it.skip("later", () => {});\n`;
    expect(staged(repo(skipped).root, skipped.replace("25_000", "2_500")).code).toBe(0);
  });

  it("may wait when another file adds a line at the number of an old skip", () => {
    // line 5 of the test file is a skip the change leaves alone, and line 5 of the new file is added
    const skipped = RED_TEST.replace('it("adds"', 'it.skip("adds"');
    const { root } = repo(skipped);
    write(root, "test/b.test.ts", "// a\n// b\n// c\n// d\nconst e = 5;\n");
    expect(staged(root, skipped.replace("25_000", "2_500")).code).toBe(0);
  });

  it("stops for a test skipped behind a modifier, as `it.concurrent.skip`", () => {
    const { code, report } = staged(repo().root, edited(['it("adds"', 'it.concurrent.skip("adds"']));
    expect([code, report]).toEqual([1, expect.stringContaining("[adds .skip]")]);
  });

  it("judges a line by the copies in its own file only", () => {
    const { root } = repo();
    write(root, "test/b.test.ts", 'it("b", () => {\n  expect(b).toBe(\n    1,\n  );\n});\n');
    write(root, "test/c.test.ts", "const c = [\n    1,\n];\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "test(read): failing test for #7");
    write(root, "test/c.test.ts", "const c = [\n    2,\n];\n");
    git(root, "add", "-A");
    expect(frozenVerdict({ cwd: root, base: "main" }).code).toBe(0);
  });

  it("stops when the file does not parse as the RED commit wrote it", () => {
    const broken = "const a = {\n  id: 1,\n";
    const { code, report } = staged(repo(broken).root, "const a = {\n  id: 2,\n};\n");
    expect([code, report]).toEqual([1, expect.stringContaining(`${FILE}  [does not parse]`)]);
  });

  it("counts several waiting lines", () => {
    const { code, report } = staged(repo().root, edited(["25_000", "2_500"], ['it("adds"', 'it("sums"']));
    expect([code, report]).toEqual([0, expect.stringContaining("2 RED test lines changed or removed")]);
  });

  it("returns the git failure when the base ref does not exist", () => {
    const failed = frozenVerdict({ cwd: repo().root, base: "nowhere" });
    expect([failed.code, failed.report]).toEqual([2, expect.stringMatching(/^frozen-verdict: git log /)]);
  });

  it("judges the file as the RED commit wrote it, not the lines where it has moved to", () => {
    const { root } = repo();
    // line 3 is now an expect call, and the frozen filler line has moved below it
    const above: [string, string] = ["\nconst filler", "\nexpect(1).toBe(1);\nconst filler"];
    write(root, FILE, edited(above));
    git(root, "commit", "-q", "-am", "feat(read): a case above");
    const moved = staged(root, edited(above, ["25_000", "2_500"]));
    expect([moved.code, moved.report.split("\n")[0]]).toEqual([0, expect.stringContaining(`${FILE}:3 `)]);
  });

  it("looks only at what the staged change takes away, not at an exception already committed", () => {
    const { root } = repo();
    write(root, FILE, edited(["added: 21", "added: 22"]));
    git(root, "commit", "-q", "-am", "fix(read): approved earlier");
    const next = staged(root, edited(["added: 21", "added: 22"], ["25_000", "2_500"]));
    expect([next.code, next.report.split("\n").length]).toEqual([0, 2]);
  });

  it("has nothing to ask when the staged change keeps every RED line", () => {
    const { root } = repo();
    expect(staged(root, `${RED_TEST}\nconst more = 1;\n`)).toEqual({
      code: 0,
      report: "frozen-verdict: no RED test line changes in the staged files",
    });
  });
});

/** `pnpm frozen:verdict` run in `cwd`. */
const run = (cwd: string, ...args: string[]) => spawnSync("node", [SCRIPT, ...args], { cwd, env, encoding: "utf8" });

describe("pnpm frozen:verdict (#724)", () => {
  it("exits 1 and prints the report when the session must stop", () => {
    const { root } = repo();
    write(root, FILE, edited(["added: 21", "added: 22"]));
    git(root, "add", "-A");
    const result = run(root, "--base", "main");
    expect([result.status, result.stdout.trim().split("\n").at(-1)]).toEqual([1, STOP]);
  });

  it("exits 2 naming the git failure when the base ref does not exist", () => {
    const result = run(repo().root, "--base", "nowhere");
    expect([result.status, result.stderr]).toEqual([
      2,
      expect.stringMatching(/^frozen-verdict: git log .* failed: fatal: /),
    ]);
  });
});
