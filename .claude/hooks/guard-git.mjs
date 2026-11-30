// PreToolUse hook (Bash): refuse the git commands that skip review or destroy work, and the tools
// this repo does not use. main changes only through a pull request with green CI (AGENTS.md
// "Process"). Exit 2 blocks the call and shows the agent the reason and the safe alternative.
import { readFileSync } from "node:fs";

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
