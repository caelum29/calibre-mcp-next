// PreToolUse hook (Bash): refuse the git commands that skip review or destroy work. main changes
// only through a pull request with green CI (AGENTS.md "Process"). Exit 2 blocks the call and
// shows the agent the reason and the safe alternative.
import { readFileSync } from "node:fs";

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
];

const input = JSON.parse(readFileSync(0, "utf8"));
const command = input.tool_input?.command ?? "";
const hit = RULES.find((rule) => rule.pattern.test(command));
if (hit) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${hit.reason}\n`);
  process.exit(2);
}
