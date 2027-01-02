// PreToolUse hook (Bash, Read, Grep): refuse a read of an env file (#723), and for Bash the git
// commands that skip review or destroy work, the copy of the Test library that writes through to the
// real one (#834), and the tools this repo does not use. main changes
// only through a pull request with green CI (AGENTS.md "Process"). Exit 2 blocks
// the call and shows the agent the reason and the safe alternative. It also runs CI's
// PR body check on `gh pr create` and `gh pr edit`, so a bad body fails before CI (#266) and
// a body it cannot read blocks (#279), as does one without a verdict for each old path of the issues it
// closes (#314). It refuses a push or `gh pr edit` on a PR that is already merged or closed (#264), and
// a merge with no code review, with a file other than Markdown changed after it, or with an undecided
// Deviation (#280); a merge it checked and allows leaves a line in the transcript (#345). It refuses
// turning auto-merge on, which merges later with no hook looking (#409). A delegated PR does not merge while
// the brake label of ADR-0068 is set, or when it cannot be read (#1010).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkClosedOldCode } from "../../scripts/lib/old-code-lookup.mjs";
import { checkPrBody } from "../../scripts/lib/pr-body-check.mjs";
import { envReadRefusal } from "./lib/env-read.mjs";
import { prBodyArgument } from "./lib/pr-body-arg.mjs";
import { autoMergeRefusal } from "./lib/auto-merge.mjs";
import { mergeVerdict } from "./lib/pr-merge.mjs";
import { finishedPrRefusal } from "./lib/pr-state.mjs";
import { libraryCopyRefusal } from "./lib/library-copy.mjs";

const WHOLE_TREE =
  "this discards the uncommitted changes in every file. To keep them, commit them first (a WIP commit is fine); otherwise check out or restore the files by name.";

// A command word starts the command or follows ; && || | $( ` or a newline, maybe after a runner.
const COMMAND_START = String.raw`(?:^|[;&|\n\x60]|\$\()\s*`;
const RUNNER = String.raw`(?:(?:npx|bunx|pnpm(?:\s+(?:exec|dlx))?|yarn(?:\s+dlx)?|xargs)(?:\s+-\S+)*\s+)?`;

/** Matches running `tool` bare, by a path ending in /tool, or through a runner, at any version. */
function runs(tool) {
  return new RegExp(String.raw`${COMMAND_START}${RUNNER}(?:[^\s;&|]*\/)?${tool}(?:@\S+)?(?=$|[\s;&|)\x60])`);
}

const RULES = [
  {
    pattern: /\bgit\s+push\b[^;&|]*\s(--force|-f)(\s|$)/,
    reason: "force-push rewrites shared history. On your own branch use --force-with-lease.",
  },
  {
    pattern: /\bgit\s+push\b[^;&|]*[\s:+](main|master)(\s|$)/,
    reason: "main changes only through a pull request with green CI. Push a branch and open a PR.",
  },
  {
    pattern: /\bgit\s+(commit|push)\b[^;&|]*\s--no-verify\b/,
    reason: "--no-verify skips the checks. Fix what the hook reports instead.",
  },
  {
    pattern: /\bgit\s+reset\b[^;&|]*\s--hard\b/,
    reason: "reset --hard discards uncommitted work. Commit or stash first, or ask Artem.",
  },
  {
    pattern: /\bgit\s+clean\b[^;&|]*\s-[a-zA-Z]*f/,
    reason: "git clean -f deletes untracked files for good. List them with git clean -n and ask Artem.",
  },
  // A path of `.` or `:/` is the whole tree; `./file` and `.githooks` are not.
  {
    pattern: /\bgit\s+checkout\b[^;&|]*\s(\.|:\/)(?=$|[\s;&|)])/,
    reason: WHOLE_TREE,
  },
  {
    pattern: /\bgit\s+checkout\b[^;&|]*\s(-f|--force)(?=$|\s)/,
    reason: WHOLE_TREE,
  },
  {
    pattern: /\bgit\s+restore\b[^;&|]*\s(\.|:\/)(?=$|[\s;&|)])/,
    // unstaging alone leaves every file's content as it is
    allows: (match) => /\s(--staged|-S)(\s|$)/.test(match) && !/\s(--worktree|-W)(\s|$)/.test(match),
    reason: WHOLE_TREE,
  },
  // #186, #193: prettier is not installed, and its failure got lost behind >/dev/null.
  {
    pattern: runs("prettier"),
    // commit messages and PR bodies name the tool after a newline or a ; without running it
    ignoresQuotedText: true,
    reason: "this repo formats with oxfmt: `pnpm exec oxfmt <files>`",
  },
];

/** The command with heredoc bodies and quoted strings emptied, so only the code is left. */
function withoutQuotedText(command) {
  return command
    .replaceAll(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "<<$2$3")
    .replaceAll(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''");
}

const input = JSON.parse(readFileSync(0, "utf8"));
// first: the one rule about Read and Grep calls, which carry no command
const envRead = envReadRefusal(input);
if (envRead !== undefined) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${envRead}\n`);
  process.exit(2);
}
if (input.tool_name === "Read" || input.tool_name === "Grep") process.exit(0);
const command = input.tool_input?.command ?? "";
const code = withoutQuotedText(command);
// Every match counts: one command may hold an allowed restore and a refused one.
const hit = RULES.find((rule) =>
  [...(rule.ignoresQuotedText ? code : command).matchAll(new RegExp(rule.pattern, "g"))].some(
    ([match]) => !rule.allows?.(match),
  ),
);
if (hit) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${hit.reason}\n`);
  process.exit(2);
}

const libraryCopy = libraryCopyRefusal(command);
if (libraryCopy !== undefined) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${libraryCopy}\n`);
  process.exit(2);
}

const cwd = input.cwd ?? process.cwd();
// before the rules that may call the network: this one needs no lookup
const autoMerge = autoMergeRefusal(command, { cwd, env: process.env });
if (autoMerge !== undefined) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${autoMerge}\n`);
  process.exit(2);
}

/** The PR body `command` gives, read from its file relative to `cwd`; undefined when it has no body flag. */
function prBody(command, cwd) {
  const body = prBodyArgument(command, { cwd });
  if (body === undefined || "text" in body) return body?.text;
  if ("unchecked" in body) return blockUnchecked(body.unchecked);
  try {
    return readFileSync(resolve(cwd, body.file), "utf8");
  } catch (error) {
    return blockUnchecked(`${body.file}: ${error.message}`);
  }
}

/** Blocks a body the hook cannot check: a note on stderr let six bodies through unseen (#279). */
function blockUnchecked(reason) {
  process.stderr.write(
    `Blocked by .claude/hooks/guard-git.mjs: The PR body was not checked: ${reason}. Write the body to a file first, then run \`gh pr create --body-file <absolute path>\` as a command of its own.\n`,
  );
  process.exit(2);
}

/** The problems CI's PR title check finds in `body`; an issue `gh` cannot read skips the Old code check. */
function bodyProblems(body) {
  const result = checkPrBody(body);
  const oldCode = checkClosedOldCode(body);
  if ("failed" in oldCode) process.stderr.write(`guard-git: the Old code check was skipped: ${oldCode.failed}\n`);
  return [...(result.ok ? [] : result.problems), ...(oldCode.problems ?? [])];
}

const body = prBody(command, cwd);
const problems = body === undefined ? [] : bodyProblems(body);
if (problems.length > 0) {
  // the lines scripts/pr-body-check.mjs prints in CI's PR title check
  process.stderr.write(
    `Blocked by .claude/hooks/guard-git.mjs: PR body check failed:\n${problems.join("\n")}\nFix the body, then run the command again.\n`,
  );
  process.exit(2);
}

// last: these two rules may call the network
const finishedPr = finishedPrRefusal(code, cwd);
if (finishedPr !== undefined) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${finishedPr}\n`);
  process.exit(2);
}

const merge = mergeVerdict(command, { cwd, env: process.env });
if (merge.refusal !== undefined) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${merge.refusal}\n`);
  process.exit(2);
}
if (merge.note !== undefined) {
  // the agent never sees the stderr of a hook that exits 0; with no permissionDecision the call still
  // goes through the normal permission flow (https://code.claude.com/docs/en/hooks#pretooluse)
  const hookSpecificOutput = { hookEventName: "PreToolUse", additionalContext: `guard-git: ${merge.note}` };
  process.stdout.write(JSON.stringify({ hookSpecificOutput }));
}
