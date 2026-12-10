// The guard-git hook refuses a merge whose PR has no code review on record, changed `src/` after it, or
// holds a Deviation Artem has not decided (#280). Git is real, on a temp repo and its bare origin; a
// stand-in `gh` answers, so no test reaches GitHub.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { env, git, script, tempDir, write } from "./temp-repo.js";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");
const BRANCH = "feat/280-x";
const UNKNOWN_SHA = "0123456789abcdef0123456789abcdef01234567";

// The stand-in for `gh`: it answers every `gh pr view` with FAKE_PR and logs each call's arguments.
const FAKE_GH = String.raw`#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "..", "gh-calls.log"), args.join(" ") + "\n");
appendFileSync(join(__dirname, "..", "gh-dirs.log"), process.cwd() + "\n");
if (process.env.FAKE_GH === "slow") setTimeout(() => {}, 8000);
else if (process.env.FAKE_GH === "fail" || args[0] !== "pr" || args[1] !== "view") {
  process.stderr.write("error connecting to api.github.com\n");
  process.exitCode = 1;
} else process.stdout.write(process.env.FAKE_PR);
`;

function commit(root: string, file: string): string {
  write(root, file, `${file}\n`);
  git(root, "add", file);
  git(root, "commit", "-q", "-m", file);
  return git(root, "rev-parse", "HEAD").trim();
}

/** A clone on BRANCH with one reviewed `src/` commit, and the bare origin it pushes to. */
function repo() {
  const base = tempDir();
  const root = join(base, "work");
  git(base, "init", "-q", "--bare", "-b", "main", "origin.git");
  git(base, "clone", "-q", "origin.git", "work");
  git(root, "switch", "-q", "-c", "main");
  commit(root, "README.md");
  git(root, "push", "-q", "-u", "origin", "main");
  git(root, "switch", "-q", "-c", BRANCH);
  const reviewed = commit(root, "src/reviewed.ts");
  script(root, "bin/gh", FAKE_GH);
  return { base, root, reviewed };
}

/** Another PR's `src/` change on origin's main, pushed from a second clone. */
function otherPrMerges(base: string): string {
  const other = join(base, "other");
  git(base, "clone", "-q", "origin.git", "other");
  commit(other, "src/other-pr.ts");
  git(other, "push", "-q", "origin", "main");
  return other;
}

function prBody({ review, deviations = "none" }: { review: string | undefined; deviations?: string }): string {
  const line = review === undefined ? "" : `- Code review: ${review}\n`;
  return `## Summary\n\nRefs #5.\n\n## Deviations\n\n${deviations}\n\n## Test plan\n\n- \`pnpm check\`: pass\n${line}`;
}

type Pr = { body: string; headRefOid: string };

function guard(root: string, pr: Pr, { command = "gh pr merge 7 --squash", answer = "pr" } = {}) {
  const run = spawnSync("node", [HOOK], {
    cwd: root,
    input: JSON.stringify({ tool_input: { command }, cwd: root }),
    env: {
      ...env,
      PATH: `${join(root, "bin")}:${env.PATH ?? ""}`,
      FAKE_GH: answer,
      FAKE_PR: JSON.stringify({ number: 7, ...pr }),
    },
    encoding: "utf8",
  });
  const log = join(root, "gh-calls.log");
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  // which fields the hook asks for is its own business; which PR it asks about is not
  const ghCalls = calls.map((call) => call.replace(/ --json \S+/, ""));
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, ghCalls };
}

const PASSES = { status: 0, stdout: "", stderr: "" };

/** A merge let through, with the line that shows in a transcript that the hook ran (#345). */
function checked(review: string, deviations = 0) {
  const additionalContext = `guard-git: PR #7 checked: review ${review}, ${deviations} Deviations decided`;
  // no permissionDecision: the call goes through the normal permission flow
  const hookSpecificOutput = { hookEventName: "PreToolUse", additionalContext };
  return { status: 0, stdout: JSON.stringify({ hookSpecificOutput }), stderr: "" };
}

describe("guard-git hook: gh pr merge and the code review (#280)", () => {
  it("passes when nothing changed after the review", () => {
    const { root, reviewed } = repo();
    const result = guard(root, { body: prBody({ review: reviewed }), headRefOid: reviewed });
    expect(result).toMatchObject(checked(reviewed));
  });

  it("refuses a body with no Code review line", () => {
    const { root, reviewed } = repo();
    expect(guard(root, { body: prBody({ review: undefined }), headRefOid: reviewed })).toMatchObject({
      status: 2,
      stderr: expect.stringMatching(/^Blocked by .*PR #7[\s\S]*no code review recorded/),
    });
  });

  it("refuses a branch commit that changed src/ after the review", () => {
    const { root, reviewed } = repo();
    commit(root, "src/late.ts");
    const headRefOid = commit(root, "docs/later.md");
    expect(guard(root, { body: prBody({ review: reviewed.slice(0, 8) }), headRefOid })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining(`src/late.ts changed after the code review at ${reviewed.slice(0, 8)}`),
    });
  });

  it("refuses a src/ file renamed out of src/ after the review", () => {
    const { root, reviewed } = repo();
    git(root, "mv", "src/reviewed.ts", "moved.ts");
    git(root, "commit", "-q", "-m", "move");
    const headRefOid = git(root, "rev-parse", "HEAD").trim();
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid })).toMatchObject({ status: 2 });
  });

  it("refuses a test changed after the review (#345)", () => {
    const { root, reviewed } = repo();
    const headRefOid = commit(root, "test/late.test.ts");
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining("test/late.test.ts changed after the code review"),
    });
  });

  it("passes when the only src/ change came from merging origin/main", () => {
    const { base, root, reviewed } = repo();
    otherPrMerges(base);
    git(root, "fetch", "-q", "origin");
    git(root, "merge", "-q", "--no-edit", "origin/main");
    const headRefOid = git(root, "rev-parse", "HEAD").trim();
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid })).toMatchObject(checked(reviewed));
  });

  // GitHub's "Update branch" button merges main on the server; this clone knows neither side yet
  it("passes when main was merged into the branch on the server", () => {
    const { base, root, reviewed } = repo();
    git(root, "push", "-q", "origin", BRANCH);
    const other = otherPrMerges(base);
    git(other, "switch", "-q", BRANCH);
    git(other, "merge", "-q", "--no-edit", "main");
    git(other, "push", "-q", "origin", BRANCH);
    const headRefOid = git(other, "rev-parse", "HEAD").trim();
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid })).toMatchObject(checked(reviewed));
  });

  it("fetches a head that is not here and refuses its src/ change", () => {
    const { base, root, reviewed } = repo();
    git(root, "push", "-q", "origin", BRANCH);
    const other = join(base, "other");
    git(base, "clone", "-q", "-b", BRANCH, "origin.git", "other");
    const headRefOid = commit(other, "src/late.ts");
    git(other, "push", "-q", "origin", BRANCH);
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining("src/late.ts changed after the code review"),
    });
  });

  it("refuses a reviewed commit that cannot be found, and says so", () => {
    const { root, reviewed } = repo();
    expect(guard(root, { body: prBody({ review: UNKNOWN_SHA }), headRefOid: reviewed })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining(`the reviewed commit ${UNKNOWN_SHA} was not found`),
    });
  });

  it("refuses a PR head that cannot be found, and says so", () => {
    const { root, reviewed } = repo();
    expect(guard(root, { body: prBody({ review: reviewed }), headRefOid: UNKNOWN_SHA })).toMatchObject({
      status: 2,
      stderr: expect.stringContaining(`the PR's head ${UNKNOWN_SHA} was not found`),
    });
  });
});

describe("guard-git hook: gh pr merge and the Deviations (#280)", () => {
  // pnpm-lock.yaml is a hard path of the merge policy (ADR-0048), so the Deviation stays Artem's to decide
  it.each([
    ["refuses a Deviation with no decision on a hard path", "- The cap is 50.", 2],
    ["passes a decided Deviation", "- The cap is 50.\n  Decided by Artem 2026-12-02: (a)", 0],
  ])("%s", (_label, deviations, status) => {
    const { root } = repo();
    const reviewed = commit(root, "pnpm-lock.yaml");
    const result = guard(root, { body: prBody({ review: reviewed, deviations }), headRefOid: reviewed });
    expect(result.status).toBe(status);
    expect(result.stderr.includes("ask Artem for a word on each Deviation")).toBe(status === 2);
    expect(result.stdout).toBe(status === 2 ? "" : checked(reviewed, 1).stdout);
  });

  it("lets a Deviation with no decision through on soft paths, decided as built by the merge policy (ADR-0048)", () => {
    const { root, reviewed } = repo();
    const result = guard(root, {
      body: prBody({ review: reviewed, deviations: "- The cap is 50." }),
      headRefOid: reviewed,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("1 Deviations decided (1 by the merge policy, ADR-0048)");
  });
});

describe("guard-git hook: a command that merges two PRs (#345)", () => {
  it("leaves a line for each", () => {
    const { root, reviewed } = repo();
    const pr = { body: prBody({ review: reviewed }), headRefOid: reviewed };
    const result = guard(root, pr, { command: "gh pr merge 7 --squash && gh pr merge 8 --squash" });
    // the stand-in gh answers PR #7 to both
    const line = `PR #7 checked: review ${reviewed}, 0 Deviations decided`;
    expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toBe(`guard-git: ${line}\n${line}`);
  });
});

describe("guard-git hook: which commands merge a PR (#280)", () => {
  const UNREVIEWED = { body: prBody({ review: undefined }), headRefOid: UNKNOWN_SHA };

  /** A repo with no commit: every merge the hook recognises is refused for its missing code review. */
  function bareRepo(): string {
    const root = tempDir();
    git(root, "init", "-q", "-b", BRANCH);
    script(root, "bin/gh", FAKE_GH);
    return root;
  }

  it.each([
    ["by number", "gh pr merge 7 --squash", "7"],
    ["by number after its flags", "gh pr merge --squash --delete-branch 7", "7"],
    ["by number after a flag with a value", "gh pr merge -s -t 'feat: x' --body \"a b\" 7", "7"],
    ["by number in quotes", 'gh pr merge "7" --squash', "7"],
    ["by a variable the command sets", "N=7; gh pr merge $N --squash", "7"],
    ["by branch", `gh pr merge ${BRANCH} --squash`, BRANCH],
    ["by URL", "gh pr merge https://github.com/o/r/pull/7", "https://github.com/o/r/pull/7"],
    ["in a named repo", "gh pr merge 7 -R o/r", "7 --repo o/r"],
    ["in a repo named with =", "gh pr merge 7 --repo=o/r", "7 --repo o/r"],
    ["with --auto=false", "gh pr merge 7 --auto=false --squash", "7"],
    ["after another command", "gh pr checks 7 && gh pr merge 7 --squash 2>&1 | tail -3", "7"],
    ["over two lines", "gh pr merge \\\n  7 --squash", "7"],
    ["by a PUT to the API", "gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=squash", "7 --repo o/r"],
    ["by a PUT with --method", "gh api --method PUT /repos/o/r/pulls/7/merge", "7 --repo o/r"],
    ["by a PUT with --method=", "gh api repos/o/r/pulls/7/merge --method=put", "7 --repo o/r"],
    ["by a PUT with -XPUT and a quoted path", 'gh api -XPUT "repos/o/r/pulls/7/merge"', "7 --repo o/r"],
    ["by a PUT to the current repo", "gh api -X PUT repos/{owner}/{repo}/pulls/7/merge", "7"],
  ])("checks a merge %s", (_label, command, pr) => {
    const result = guard(bareRepo(), UNREVIEWED, { command });
    expect([result.status, result.ghCalls]).toEqual([2, [`pr view ${pr}`]]);
  });

  it.each([
    ["with only flags", "gh pr merge --squash --delete-branch"],
    ["before a redirect", "gh pr merge --squash 2>&1 | tail -3"],
    ["before a redirect to a file", 'gh pr merge --squash > "$TMPDIR/merge.log" 2>&1'],
  ])("checks the current branch's PR for a merge %s", (_label, command) => {
    const result = guard(bareRepo(), UNREVIEWED, { command });
    expect([result.status, result.ghCalls]).toEqual([2, ["pr view"]]);
  });

  it.each([
    ["a variable set nowhere", "gh pr merge $NO_SUCH_280 --squash", "$NO_SUCH_280"],
    ["a command substitution", "gh pr merge $(gh pr list -q x) --squash", "a command substitution"],
    ["an API path it cannot expand", "gh api -X PUT repos/o/r/pulls/$NO_SUCH_280/merge", "$NO_SUCH_280"],
  ])("refuses a PR named by %s, which it cannot look up", (_label, command, unknown) => {
    const result = guard(bareRepo(), UNREVIEWED, { command });
    expect(result).toMatchObject({ status: 2, stderr: expect.stringContaining(unknown), ghCalls: [] });
    expect(result.stderr).toContain("name the PR by its number");
  });

  it.each([
    ["turning auto-merge off", "gh pr merge 7 --disable-auto"],
    ["the command's help", "gh pr merge --help"],
    ["reading whether a PR is merged", "gh api repos/o/r/pulls/7/merge"],
    ["a PUT to another endpoint", "gh api -X PUT repos/o/r/issues/7/labels"],
    ["a commit message that names it", 'git commit -m "docs: gh pr merge 7"'],
    ["a heredoc that names it", "cat > note.md <<'EOF'\ngh pr merge 7\nEOF"],
    ["a view of the PR", "gh pr view 7"],
  ])("makes no gh call for %s", (_label, command) => {
    expect(guard(bareRepo(), UNREVIEWED, { command })).toEqual({ ...PASSES, ghCalls: [] });
  });
});

// #279: the agent never sees the stderr of a hook that exits 0; additionalContext reaches it
describe("guard-git hook: a merge whose lookup fails (#280)", () => {
  it.each([
    ["fails", "fail", "error connecting to api.github.com"],
    ["does not answer in 5 s", "slow", "gh did not answer in 5 s"],
  ])("passes with a note the agent sees when gh %s", { timeout: 20_000 }, (_label, answer, reason) => {
    const { root, reviewed } = repo();
    const result = guard(root, { body: "", headRefOid: reviewed }, { answer });
    expect(result.status).toBe(0);
    // no permissionDecision: the call goes through the normal permission flow
    expect(JSON.parse(result.stdout)).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: expect.stringContaining(reason) },
    });
  });
});

/** A repo whose PR has no code review on record, so every merge the hook recognises is refused. */
function unreviewed() {
  const { base, root, reviewed } = repo();
  return { base, root, pr: { body: prBody({ review: undefined }), headRefOid: reviewed } };
}

/** The directory of each call to the stand-in `gh`. */
const ghDirs = (root: string) => readFileSync(join(root, "gh-dirs.log"), "utf8").trim().split("\n");

describe("guard-git hook: what a merge command is (#280 review)", () => {
  it.each([
    ["a comment line", "# gh pr merge 7 comes later\ngit status"],
    ["a comment after a command", "git status # then gh pr merge 7"],
  ])("makes no gh call for %s", (_label, command) => {
    const { root, pr } = unreviewed();
    expect(guard(root, pr, { command })).toEqual({ ...PASSES, ghCalls: [] });
  });

  it.each([
    ["an absolute path", (dir: string) => `cd ${dir} && gh pr merge --squash`],
    ["a relative path in quotes", () => 'cd "../elsewhere"; gh pr merge --squash'],
    ["the last of two", (dir: string) => `cd / && cd ${dir} && gh pr merge --squash`],
  ])("looks the PR up in the directory the command changes to, by %s", (_label, command) => {
    const { base, root, pr } = unreviewed();
    const dir = join(base, "elsewhere");
    git(base, "init", "-q", "elsewhere");
    const result = guard(root, pr, { command: command(dir) });
    expect([result.status, ghDirs(root)]).toEqual([2, [dir]]);
  });

  it("looks the PR up in its own directory after a cd it cannot expand", () => {
    const { root, pr } = unreviewed();
    const result = guard(root, pr, { command: 'cd "$(git rev-parse --show-toplevel)" && gh pr merge 7' });
    expect([result.status, ghDirs(root)]).toEqual([2, [root]]);
  });
});

describe("guard-git hook: merges the first fixes let through (#280 second review)", () => {
  it("checks a merge after a comment with an apostrophe", () => {
    const { root, pr } = unreviewed();
    const command = "# don't wait for it\ngh pr merge 7 --subject 'x'";
    expect(guard(root, pr, { command })).toMatchObject({ status: 2, ghCalls: ["pr view 7"] });
  });

  it.each([
    ["a directory that does not exist", "cd /nonexistent-280; gh pr merge 7"],
    ["the previous directory", "cd -; gh pr merge 7"],
    ["a subshell that is closed", "(cd bin && ls); gh pr merge 7"],
  ])("looks the PR up in its own directory after a cd to %s", (_label, command) => {
    const { root, pr } = unreviewed();
    expect([guard(root, pr, { command }).status, ghDirs(root)]).toEqual([2, [root]]);
  });

  it.each([
    ["after then", "if true; then cd bin && gh pr merge 7; fi"],
    ["with an option", "cd -P bin && gh pr merge 7"],
    ["with --", "cd -- bin && gh pr merge 7"],
  ])("follows a cd %s", (_label, command) => {
    const { root, pr } = unreviewed();
    expect([guard(root, pr, { command }).status, ghDirs(root)]).toEqual([2, [join(root, "bin")]]);
  });
});

const MUTATION = 'mutation { enablePullRequestAutoMerge(input: {pullRequestId: "x"}) { clientMutationId } }';

describe("guard-git hook: auto-merge (#409)", () => {
  it.each([
    ["after the selector", "gh pr merge 1 --squash --auto"],
    ["before the selector", "gh pr merge --auto 1"],
    ["with =true", "gh pr merge 1 --squash --auto=true"],
    ["in quotes", 'gh pr merge 1 "--auto"'],
    ["for the current branch's PR", "gh pr merge --auto --squash"],
    ["after gh pr ready", "gh pr ready 373 && gh pr merge 373 --squash --auto"],
  ])("refuses gh pr merge --auto %s, naming the fix, with no gh call", (_label, command) => {
    const { root, pr } = unreviewed();
    expect(guard(root, pr, { command })).toEqual({
      status: 2,
      stdout: "",
      stderr: expect.stringMatching(
        /^Blocked by .*auto-merge[\s\S]*wait for CI[\s\S]*`gh pr merge <N>` without --auto/,
      ),
      ghCalls: [],
    });
  });

  it.each([
    ["in -f query=", `gh api graphql -f query='${MUTATION}'`],
    ["in --raw-field query=", `gh api graphql --raw-field query='${MUTATION}'`],
    ["in a variable the command sets", `Q='${MUTATION}'; gh api graphql -f "query=$Q"`],
    ["in a heredoc read from stdin", `gh api graphql -F query=@- <<'EOF'\n${MUTATION}\nEOF`],
    ["piped to stdin", `echo '${MUTATION}' | gh api graphql -F query=@-`],
  ])("refuses a GraphQL enablePullRequestAutoMerge %s", (_label, command) => {
    const { root, pr } = unreviewed();
    expect(guard(root, pr, { command })).toMatchObject({ status: 2, stderr: expect.stringContaining("auto-merge") });
  });

  it.each([
    ["-F query=@<file>", "gh api graphql -F query=@q.graphql"],
    ["--field=query=@<file>", "gh api graphql --field=query=@q.graphql"],
    ["--input <file>", "gh api graphql --input q.json"],
    ["a redirect to stdin", "gh api graphql -F query=@- < q.graphql"],
    ["a file after a cd", "cd sub && gh api graphql -F query=@r.graphql"],
  ])("refuses a GraphQL enablePullRequestAutoMerge read from a file by %s", (_label, command) => {
    const { root, pr } = unreviewed();
    write(root, "q.graphql", MUTATION);
    write(root, "q.json", JSON.stringify({ query: MUTATION }));
    write(root, "sub/r.graphql", MUTATION);
    expect(guard(root, pr, { command })).toMatchObject({ status: 2, stderr: expect.stringContaining("auto-merge") });
  });

  it.each([
    ["turning auto-merge off", "gh pr merge 1 --disable-auto"],
    ["a GraphQL query without the mutation", "gh api graphql -f query='{ viewer { login } }'"],
    ["a query file it cannot open", "gh api graphql -F query=@no-such-409.graphql"],
    ["a commit message that names the mutation", 'git commit -m "docs: enablePullRequestAutoMerge"'],
    ["another API call that names it", "gh api repos/o/r/issues -f title=enablePullRequestAutoMerge"],
    [
      "a GraphQL field other than the query",
      "gh api graphql -f query='{ viewer { login } }' -f note=enablePullRequestAutoMerge",
    ],
    ["a -f query that names a file, sent as text", "gh api graphql -f query=@q.graphql"],
    [
      "a clean query file on stdin before a command that names the mutation",
      'gh api graphql -F query=@- < ok.graphql; git commit -m "enablePullRequestAutoMerge"',
    ],
  ])("passes %s", (_label, command) => {
    const { root, pr } = unreviewed();
    write(root, "ok.graphql", "{ viewer { login } }");
    expect(guard(root, pr, { command })).toEqual({ ...PASSES, ghCalls: [] });
  });
});

describe("guard-git hook: --auto as a flag's value (#409 review)", () => {
  it.each([
    ["the body", 'gh pr merge 7 --body "--auto"'],
    ["the subject", "gh pr merge 7 --subject --auto"],
  ])("checks the merge as today when --auto is %s", (_label, command) => {
    const { root, pr } = unreviewed();
    const result = guard(root, pr, { command });
    expect([result.status, result.ghCalls]).toEqual([2, ["pr view 7"]]);
  });
});

// #421: guard-git read every two-character word as one it cannot expand
describe("guard-git hook: two-character words (#421)", () => {
  it.each([
    ["a two-digit number", "gh pr merge 12 --squash", "12"],
    ["a two-digit number in quotes", 'gh pr merge "12"', "12"],
    ["a two-character repo", "gh pr merge 7 -R ab", "7 --repo ab"],
    ["a two-character API path part", "gh api -X PUT repos/o/ab/pulls/12/merge", "12 --repo o/ab"],
  ])("looks up a PR named by %s", (_label, command, pr) => {
    const { root, pr: unreviewedPr } = unreviewed();
    const result = guard(root, unreviewedPr, { command });
    expect([result.status, result.ghCalls]).toEqual([2, [`pr view ${pr}`]]);
  });

  it("looks the PR up in the parent directory after cd ..", () => {
    const { base, root, pr } = unreviewed();
    const result = guard(root, pr, { command: "cd .. && gh pr merge 7" });
    expect([result.status, ghDirs(root)]).toEqual([2, [base]]);
  });

  it("looks the PR up in a two-character directory after cd into it", () => {
    const { root, pr } = unreviewed();
    git(root, "init", "-q", "ab");
    const result = guard(root, pr, { command: "cd ab; gh pr merge 7" });
    expect([result.status, ghDirs(root)]).toEqual([2, [join(root, "ab")]]);
  });

  it.each([
    ["a positional parameter", "gh pr merge $1", "$1"],
    ["the exit status", "gh pr merge $?", "$?"],
    ["a variable set nowhere", "gh pr merge $NO_SUCH", "$NO_SUCH"],
  ])("still refuses a PR named by %s", (_label, command, unknown) => {
    const { root, pr } = unreviewed();
    const result = guard(root, pr, { command });
    expect(result).toMatchObject({ status: 2, stderr: expect.stringContaining(unknown), ghCalls: [] });
    expect(result.stderr).toContain("name the PR by its number");
  });
});

describe("guard-git hook: auto-merge after a cd into a two-character directory (#421 review)", () => {
  it("refuses a GraphQL enablePullRequestAutoMerge read from a file there", () => {
    const { root, pr } = unreviewed();
    write(root, "ab/r.graphql", MUTATION);
    const command = "cd ab && gh api graphql -F query=@r.graphql";
    expect(guard(root, pr, { command })).toMatchObject({ status: 2, stderr: expect.stringContaining("auto-merge") });
  });
});
