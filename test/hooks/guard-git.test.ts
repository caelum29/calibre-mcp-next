// The guard-git PreToolUse hook refuses the git commands that skip review or destroy uncommitted
// work, and tools this repo does not use. Retro 6: an agent appended `git checkout -- .` to a
// command while a 257-file move sat uncommitted, and only the auto-mode classifier stopped it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ghEnv, type IssueAnswers } from "../scripts/issue-gh.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");

function guard(command: string) {
  return spawnSync("node", [HOOK], { input: JSON.stringify({ tool_input: { command } }), encoding: "utf8" });
}

describe("guard-git hook", () => {
  it.each([
    ["the whole tree from the index", "git checkout -- ."],
    ["the whole tree without --", "git checkout ."],
    ["the whole tree from a commit", "git checkout origin/main -- ."],
    ["a forced checkout", "git checkout -f main"],
    ["a whole-tree restore", "git restore ."],
    ["a whole-tree restore from the top", "git restore :/"],
    ["a restore of index and worktree", "git restore --staged --worktree ."],
    ["a discard at the end of a longer command", "sd 'a' 'b' src/x.ts; git checkout -- . 2>/dev/null; echo done"],
  ])("refuses discarding %s", (_label, command) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("commit them first")]);
  });

  it.each([
    ["a new branch", "git checkout -b fix/1 origin/main"],
    ["a branch switch", "git checkout main"],
    ["one named file", "git checkout src/app/x.ts"],
    ["a folder from main", "git checkout origin/main -- .githooks"],
    ["a dot-relative file", "git checkout -- ./src/app/x.ts"],
    ["unstaging everything", "git restore --staged ."],
    ["one restored file", "git restore src/app/x.ts"],
  ])("allows %s", (_label, command) => {
    expect(guard(command).status).toBe(0);
  });

  it.each([
    ["force-push", "git push --force origin fix/1", "force-push"],
    ["a push to main", "git push origin main", "pull request"],
    ["--no-verify", "git commit -m x --no-verify", "--no-verify"],
    ["reset --hard", "git reset --hard origin/main", "reset --hard"],
    ["clean -f", "git clean -fd", "git clean -n"],
  ])("still refuses %s", (_label, command, reason) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(reason)]);
  });

  // #186, #193: sessions ran prettier, which is not installed here, and lost the failure.
  it.each([
    ["through pnpm exec", "pnpm exec prettier --write a.ts"],
    ["through npx", "npx prettier --check ."],
    ["as a pnpm script shorthand", "pnpm prettier --write x"],
    ["at a pinned version", "npx prettier@3 --write x"],
    ["by its bin path", "node_modules/.bin/prettier --check ."],
    ["after another command", "pnpm check && pnpm exec prettier --write a.ts"],
    ["bare", "prettier --write a.ts"],
    ["through pnpm dlx", "pnpm dlx prettier --write a.ts"],
    ["through yarn dlx", "yarn dlx prettier --write a.ts"],
    ["through bunx", "bunx prettier --write a.ts"],
    ["inside a command substitution", "echo $(prettier --version)"],
    ["on a new line", "cd src\nprettier --write a.ts"],
    ["as the command xargs runs", "git diff --name-only | xargs prettier --write"],
    ["after a heredoc", "cat > a.ts <<EOF\nx\nEOF\nprettier --write a.ts"],
  ])("refuses running prettier %s", (_label, command) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([
      2,
      expect.stringContaining("formats with oxfmt: `pnpm exec oxfmt <files>`"),
    ]);
  });

  it.each([
    ["a search for the word", "grep prettier package.json"],
    ["a commit message naming it", 'git commit -m "chore: drop prettier"'],
    ["its config file", "cat .prettierrc"],
    ["the formatter this repo uses", "pnpm exec oxfmt a.ts"],
    ["a longer word", "pnpm exec prettier-plugin-x"],
    ["a multi-line commit message", 'git commit -m "fix: x\n\nprettier --write was not installed"'],
    ["a separator inside quotes", "echo 'a; prettier b'"],
    ["a heredoc body", "cat > note.md <<'EOF'\nprettier --write a.ts\nEOF\ngit add note.md"],
  ])("allows %s", (_label, command) => {
    expect(guard(command).status).toBe(0);
  });
});

// #266: a PR body CI rejects was found only after the session stopped (PR #254); the hook runs the
// same check on `gh pr create` and `gh pr edit` and prints the problem lines CI prints.
const CI_CHECK = join(import.meta.dirname, "../../scripts/pr-body-check.mjs");
const BAD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone. The cap stays at 50.\n\n## Left undone\n\nnone\n";
const GOOD_BODY = "## Summary\n\nCloses #5.\n\n## Deviations\n\nnone\n\n## Left undone\n\nnone\n";
const WRITE_FIRST =
  "Write the body to a file first, then run `gh pr create --body-file <absolute path>` as a command of its own.";
const NONE_STANDS_ALONE = "`## Deviations` says `none` and then more text: `none` stands alone on its line.";

// the bodies close #5, which the stand-in `gh` answers with no Old code unless a test says so (#314)
function guardIn(cwd: string, command: string, issues: IssueAnswers = { 5: "" }) {
  return spawnSync("node", [HOOK], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    env: ghEnv(issues),
    encoding: "utf8",
  });
}

/** What CI's PR title check prints to stderr for `body`. */
function ciStderr(body: string): string {
  return spawnSync("node", [CI_CHECK], { env: { ...ghEnv({ 5: "" }), BODY: body }, encoding: "utf8" }).stderr;
}

describe("guard-git hook: the PR body check before gh pr create and edit (#266)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-pr-body-"));
  writeFileSync(join(dir, "bad.md"), BAD_BODY);
  writeFileSync(join(dir, "good.md"), GOOD_BODY);
  const bad = join(dir, "bad.md");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.each([
    [
      "--body-file with a path relative to the command's directory",
      "gh pr create --title 'fix: x' --body-file bad.md --draft",
    ],
    ["-F", `gh pr create --draft -F ${bad}`],
    ["gh pr edit --body-file", `gh pr edit 12 --body-file ${bad}`],
    ["a heredoc --body", `gh pr create --title "fix: x" --body "$(cat <<'EOF'\n${BAD_BODY}EOF\n)"`],
    ["a single-quoted --body", `gh pr create --body '${BAD_BODY}' --draft`],
    ["a double-quoted -b", `gh pr edit 12 -b "${BAD_BODY}"`],
    ["a gh command after another command", "pnpm check && gh pr create --body-file bad.md"],
  ])("blocks a body CI rejects, given by %s, with the lines CI prints", (_label, command) => {
    const result = guardIn(dir, command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(ciStderr(BAD_BODY))]);
    expect(result.stderr).toContain(NONE_STANDS_ALONE);
  });

  it.each([
    ["a valid --body-file", "gh pr create --body-file good.md"],
    ["a valid heredoc --body", `gh pr create --body "$(cat <<'EOF'\n${GOOD_BODY}EOF\n)"`],
    ["a valid quoted --body", `gh pr edit 3 --body '${GOOD_BODY}'`],
    ["no body", "gh pr create --fill --draft"],
    ["another gh command", `gh pr view 12 --json body`],
    ["a commit message that quotes the command", `git commit -m "docs: run gh pr create --body-file ${bad}"`],
  ])("allows %s", (_label, command) => {
    expect(guardIn(dir, command).status).toBe(0);
  });

  // #279: these passed with a note on stderr the agent never saw; now they block
  it.each([
    ["a body from stdin", `gh pr create --body-file - < ${bad}`, "stdin"],
    ["a body in a variable", 'gh pr create --body "$BODY"', "--body"],
    ["a body from another command", `gh pr create --body "$(cat ${bad})"`, "--body"],
    ["a body file it cannot read", "gh pr create --body-file missing.md", "missing.md"],
  ])("blocks %s, which it cannot check", (_label, command, reason) => {
    const result = guardIn(dir, command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(reason)]);
    expect(result.stderr).toContain(WRITE_FIRST);
  });
});

// #266 code review: the hook must not block a valid command over text that is not its body
describe("guard-git hook: what is not the PR body (#266 review)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-pr-body-review-"));
  writeFileSync(join(dir, "bad.md"), BAD_BODY);
  writeFileSync(join(dir, "good.md"), GOOD_BODY);
  const bad = join(dir, "bad.md");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const goodBodyNaming = (text: string) => GOOD_BODY.replace("Closes #5.", `Closes #5. ${text}`);

  // #279: a body the hook cannot read before the command runs blocks; it passed before
  it.each([
    [
      "a body file the same command writes first from an unquoted heredoc",
      `cat > bad.md <<EOF\n${GOOD_BODY}EOF\ngh pr create --body-file bad.md`,
    ],
    ["a relative body file after a cd", "cd sub && gh pr create --body-file bad.md"],
  ])("blocks %s, which it cannot check", (_label, command) => {
    const result = guardIn(dir, command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(WRITE_FIRST)]);
  });

  it.each([
    [
      "a quoted gh command before the real one",
      `git commit -m "$(cat <<'EOF'\nfix: x\n\ngh pr create --body-file ${bad} now checks\nEOF\n)" && gh pr create --body-file good.md`,
    ],
    ["a flag inside the body", `gh pr create --body "$(cat <<'EOF'\n${goodBodyNaming(`Use -F ${bad} for it.`)}EOF\n)"`],
    ["a flag of the next command", "gh pr create --fill; grep -F bad.md notes.txt"],
    ["a flag inside the title", `gh pr create --title "x -F ${bad} y" --body-file good.md`],
  ])("allows %s", (_label, command) => {
    expect(guardIn(dir, command).status).toBe(0);
  });

  it("still blocks a bad body file before the next command", () => {
    expect(guardIn(dir, "gh pr create --body-file bad.md; echo done").status).toBe(2);
  });
});

// #279: six of seven real calls passed the body file through a shell variable, and the one that ran
// CI's check on it first was skipped because it read the file; every such body is checked now.
describe("guard-git hook: a body file named through a variable or read first (#279)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-pr-body-var-"));
  writeFileSync(join(dir, "bad.md"), BAD_BODY);
  writeFileSync(join(dir, "good.md"), GOOD_BODY);
  const bad = join(dir, "bad.md");
  const good = join(dir, "good.md");
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** guard-git run with `HOME` set to the temp directory. */
  const guardWithHome = (command: string) =>
    spawnSync("node", [HOOK], {
      input: JSON.stringify({ tool_input: { command }, cwd: dir }),
      env: { ...ghEnv({ 5: "" }), HOME: dir },
      encoding: "utf8",
    });

  it.each([
    ["a variable set earlier in the command", `F=${bad}; gh pr create --body-file "$F"`],
    [
      "a body file the command runs CI's check on first",
      `F=${bad}; BODY="$(cat "$F")" node scripts/pr-body-check.mjs && gh pr edit 1 --body-file "$F"`,
    ],
    ["$HOME from the hook's environment", 'gh pr create --body-file "$HOME/bad.md"'],
  ])("blocks a body CI rejects, named through %s, with the lines CI prints", (_label, command) => {
    const result = guardWithHome(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(ciStderr(BAD_BODY))]);
  });

  it.each([
    ["a variable set earlier in the command", `F=${good}; gh pr create --body-file "$F"`],
    ["a body file read first", `F=${good}; cat "$F" && gh pr edit 1 --body-file "$F"`],
    ["$HOME from the hook's environment", 'gh pr create --body-file "$HOME/good.md"'],
    ["an edit with no body flag", "gh pr edit 5 --add-label x"],
  ])("allows a valid body, or none, named through %s", (_label, command) => {
    expect(guardWithHome(command).status).toBe(0);
  });

  it.each([
    [
      "a body file the command writes first from an unquoted heredoc",
      `F=${join(dir, "new.md")}\ncat > "$F" <<EOF\n${GOOD_BODY}EOF\ngh pr create --body-file "$F"`,
      "writes",
    ],
    ["a variable set nowhere", 'gh pr create --body-file "$NO_SUCH_VARIABLE_279/pr.md"', "$NO_SUCH_VARIABLE_279"],
    ["--body with a variable", 'gh pr create --body "$B"', "--body"],
    ["--body with a command substitution", 'gh pr create --body "$(cat f.md)"', "--body"],
  ])("blocks %s with the write-it-first message", (_label, command, reason) => {
    const result = guardWithHome(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(`The PR body was not checked: `)]);
    expect(result.stderr).toContain(reason);
    expect(result.stderr).toContain(WRITE_FIRST);
  });
});

// #346: the body a quoted heredoc writes in the same command is checked, not refused unread
describe("guard-git hook: a body file the same command writes from a quoted heredoc (#346)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-pr-body-heredoc-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const writeThenCreate = (body: string) =>
    `cat > ${dir}/body.md <<'BODY'\n${body}BODY\ngh pr create --title "fix: x" --body-file ${dir}/body.md`;

  it("allows a good body", () => {
    expect(guardIn(dir, writeThenCreate(GOOD_BODY)).status).toBe(0);
  });

  it("blocks a body with no Deviations section, with the line CI prints", () => {
    const body = GOOD_BODY.replace("## Deviations\n\nnone\n\n", "");
    const result = guardIn(dir, writeThenCreate(body));
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(ciStderr(body))]);
    expect(result.stderr).toContain("## Deviations");
  });

  it("still blocks a body printf writes", () => {
    const result = guardIn(dir, "printf '## Summary' > b.md; gh pr create --body-file b.md");
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(WRITE_FIRST)]);
  });
});

// #367: a git command piped into tail or head between the heredoc and gh does not hide the body
describe("guard-git hook: a heredoc body past a git command piped into tail (#367)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-pr-body-tail-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const pushThenCreate = (body: string) =>
    `cat > ${dir}/body.md <<'BODY'\n${body}BODY\ngit push -u origin x 2>&1 | tail -3 && gh pr create --title "fix: x" --body-file ${dir}/body.md`;

  it("allows a good body", () => {
    expect(guardIn(dir, pushThenCreate(GOOD_BODY)).status).toBe(0);
  });

  it("blocks a body with no Deviations section, with the line CI prints", () => {
    const body = GOOD_BODY.replace("## Deviations\n\nnone\n\n", "");
    const result = guardIn(dir, pushThenCreate(body));
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(ciStderr(body))]);
  });

  it("tells the agent to quote the delimiter of an unquoted heredoc", () => {
    const command = `cat > ${dir}/body.md <<EOF\n${GOOD_BODY}EOF\ngh pr create --title "fix: x" --body-file ${dir}/body.md`;
    const result = guardIn(dir, command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("<<'EOF'")]);
  });
});

// #314: the hook holds `## Old code` against the closed issue's `### Old code`, as CI does
describe("guard-git hook: the Old code verdicts (#314)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-old-code-"));
  writeFileSync(join(dir, "good.md"), GOOD_BODY);
  writeFileSync(join(dir, "bad.md"), BAD_BODY);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const SKIPPED = "guard-git: the Old code check was skipped: cannot read #5: ";

  it.each(["gh pr create --body-file good.md", "gh pr edit 3 --body-file good.md"])(
    "blocks %j when the body closes a porting issue without its verdicts",
    (command) => {
      const result = guardIn(dir, command, { 5: "### Old code\n`src/a.ts`\n" });
      expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("`## Old code` is missing")]);
      expect(result.stderr).toContain("`src/a.ts`");
    },
  );

  it("lets the command through when gh fails, with one line that says why", () => {
    const result = guardIn(dir, "gh pr create --body-file good.md", "fail");
    expect([result.status, result.stderr]).toEqual([0, `${SKIPPED}error connecting to api.github.com\n`]);
  });

  it("lets the command through when gh does not answer in 5 s", { timeout: 20_000 }, () => {
    const result = guardIn(dir, "gh pr create --body-file good.md", "slow");
    expect([result.status, result.stderr]).toEqual([0, `${SKIPPED}gh did not answer in 5 s\n`]);
  });

  it("still blocks on the body's other problems when gh fails", () => {
    const result = guardIn(dir, "gh pr create --body-file bad.md", "fail");
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining(NONE_STANDS_ALONE)]);
  });
});

// #408: an approval line `frozen-red-tests` would fail is refused before the PR is opened
const withException = (approval: string) =>
  `${GOOD_BODY}\n## Frozen-test exception\n\n- test/read/a.test.ts: the fixture. ${approval}\n`;

describe("guard-git hook: the Frozen-test exception format (#408)", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-git-frozen-exception-"));
  writeFileSync(join(dir, "bad.md"), withException('Approved by Artem 2026-12-05 ("2 a").'));
  writeFileSync(join(dir, "good.md"), withException('Approved by Artem 2026-12-05: kind 2 "2 a".'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("blocks `gh pr create --body-file` with an approval that has no colon after the date", () => {
    const result = guardIn(dir, "gh pr create --body-file bad.md");
    expect([result.status, result.stderr]).toEqual([
      2,
      expect.stringContaining(
        "has no approval with a kind for test/read/a.test.ts: write `Approved by Artem <YYYY-MM-DD>: kind <N> …`",
      ),
    ]);
  });

  it("allows the same body with a colon after the date", () => {
    expect(guardIn(dir, "gh pr create --body-file good.md").status).toBe(0);
  });
});
