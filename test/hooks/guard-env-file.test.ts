// The guard-git PreToolUse hook refuses an agent's read of an env file, whose values would land in
// the transcript; only the names of its variables may be listed (#723, after #514). No test here
// opens a file: the hook judges the tool call as text.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");
const SETTINGS = join(import.meta.dirname, "../../.claude/settings.json");
const NAMES_ONLY = "grep -o '^[A-Z_]*='";

function call(tool_name: string, tool_input: Record<string, string>) {
  return spawnSync("node", [HOOK], { input: JSON.stringify({ tool_name, tool_input }), encoding: "utf8" });
}

const bash = (command: string) => call("Bash", { command });

/** What a refused call gives: exit 2, why, and the command that lists the names. */
const REFUSED = [2, expect.stringMatching(/transcript[\s\S]*grep -o '\^\[A-Z_\]\*=' /)];

describe("guard-git hook: reading an env file in Bash (#723)", () => {
  const readers = [
    "cat",
    "sed -n 1,5p",
    "grep PASSWORD",
    "rg PASSWORD",
    "head",
    "tail -n 3",
    "awk '{print}'",
    "less",
    "more",
    "source",
    ".",
  ];
  const files = [".env", "/work/app/.env", ".env.local"];

  it.each(readers.flatMap((reader) => files.map((file) => `${reader} ${file}`)))("refuses `%s`", (command) => {
    const result = bash(command);
    expect([result.status, result.stderr]).toEqual(REFUSED);
  });

  it.each([
    ["the masking sed of #514", "sed 's/PASSWORD=.*/***/' .env | head"],
    ["a double-quoted path", 'cat "/work/my app/.env"'],
    ["a single-quoted name", "cat '.env'"],
    ["an input redirect", "head -n 2 < .env"],
    ["an input redirect with no space", "grep KEY <.env"],
    ["a redirect with no command, which zsh prints", "< .env"],
    ["the second file", "cat README.md .env"],
    ["a later command", "cd /work/app && cat .env"],
    ["a later line", "ls\ncat .env"],
    ["a pipe", "cat .env | wc -l"],
    ["a command substitution", 'echo "$(cat .env)"'],
    ["a backtick substitution", "echo `cat .env`"],
    ["a process substitution", "diff <(cat .env) other.txt"],
    ["a substitution in an unquoted heredoc", "cat > note.md <<EOF\n$(cat .env)\nEOF"],
    ["a command after a heredoc", "cat > note.md <<'EOF'\ntext\nEOF\ncat .env"],
    ["an if body", "if true; then cat .env; fi"],
    ["a variable set for the reader", "LC_ALL=C grep KEY .env"],
    ["a runner", "xargs -n 1 cat .env"],
    ["a reader by its path", "/bin/cat .env"],
    ["a glob over the env files", "cat .env*"],
    ["a brace over the env files", "cat .env{,.local}"],
    ["a recursive search that names it", "grep -r --include=.env KEY ."],
    ["an rg glob that names it", "rg --hidden -g '.env*' KEY"],
    ["a pattern file", "grep -f .env notes.txt"],
    ["a command after a shift in arithmetic", "echo $((1<<2))\ncat .env"],
    ["a command after a shift by a variable", "echo $((1<<n))\ncat .env"],
    ["a shell given the command", "bash -c 'source .env && pnpm dev'"],
    ["a shell given the command with joined options", 'zsh -lc "cat .env"'],
    ["an eval", "eval 'cat .env'"],
    ["a sourced file after a runner", "command . .env"],
    ["a shell behind an assignment", "FOO=1 bash -c 'source .env && pnpm dev'"],
    ["a shell behind a runner", "timeout 60 bash -c 'cat .env'"],
    ["a shell in an if condition", "if bash -c 'grep KEY .env'; then echo; fi"],
    ["an eval behind a runner", "command eval 'cat .env'"],
  ])("refuses %s", (_label, command) => {
    const result = bash(command);
    expect([result.status, result.stderr]).toEqual(REFUSED);
  });

  it("names the file in the command it offers, and no value", () => {
    expect(bash("cat /work/app/.env.local").stderr).toContain(`${NAMES_ONLY} /work/app/.env.local`);
  });

  it.each([
    ["on .env", "grep -o '^[A-Z_]*=' .env"],
    ["on an absolute path", "grep -o '^[A-Z_]*=' /work/app/.env.local"],
    ["with the pattern in double quotes", 'grep -o "^[A-Z_]*=" .env'],
    ["piped further", "grep -o '^[A-Z_]*=' .env | sort | head -n 20"],
    ["with stderr dropped", "grep -o '^[A-Z_]*=' .env 2>/dev/null"],
    ["as an extended pattern", "grep -oE '^[A-Z_]+=' .env"],
    ["as an extended pattern, options swapped", "grep -Eo '^[A-Z_]+=' .env"],
  ])("allows the names-only listing %s", (_label, command) => {
    expect(bash(command).status).toBe(0);
  });

  it.each([
    ["another pattern", "grep -o '^[A-Z_]*=.*' .env"],
    ["no -o", "grep '^[A-Z_]*=' .env"],
    ["an inverted match", "grep -o -v '^[A-Z_]*=' .env"],
    ["context lines", "grep -o -A1 '^[A-Z_]*=' .env"],
    ["a second pattern", "grep -o '^[A-Z_]*=' -e '.*' .env"],
    ["options joined", "grep -ov '^[A-Z_]*=' .env"],
    ["another extended pattern", "grep -oE '^[A-Z_]+=.+' .env"],
    ["an extended pattern and context lines", "grep -oE -A1 '^[A-Z_]+=' .env"],
  ])("refuses the listing with %s", (_label, command) => {
    const result = bash(command);
    expect([result.status, result.stderr]).toEqual(REFUSED);
  });

  it.each([
    ["a search for the name", String.raw`grep -n '\.env' .gitignore`],
    ["an unescaped search for the name", "grep -rn .env docs"],
    ["a search with -e for the name", "grep -n -e .env -e dist .gitignore"],
    ["context lines around the name", "grep -A 3 .env README.md"],
    ["a sed script naming it", "sed -n '/.env/p' .gitignore"],
    ["a search that leaves it out", "grep -r --exclude=.env KEY ."],
    ["an rg search that leaves it out", "rg -g '!.env' KEY"],
    ["a commit message", 'git commit -m "fix: refuse cat .env"'],
    ["a heredoc commit message", "git commit -m \"$(cat <<'EOF'\nfix: refuse `cat .env`\nEOF\n)\""],
    ["a heredoc body", "gh issue comment 5 --body \"$(cat <<'EOF'\nRun `source .env`, then $(cat .env).\nEOF\n)\""],
    ["a heredoc written to a file", "cat > body.md <<'EOF'\ncat .env\nEOF"],
    ["a comment", "ls # then cat .env"],
    ["a listing", "ls -la .env"],
    ["a test for the file", "test -f .env"],
    ["a copy of the example", "cp .env.example .env"],
    ["node loading it", "node --env-file-if-exists=.env dist/main.js"],
    ["a find by name", "find . -name .env"],
    ["the example", "cat .env.example"],
    ["the example by path", "grep KEY /work/app/.env.example"],
    ["sourcing the example", ". ./.env.example"],
    ["another file", "cat src/env.ts .envrc"],
    ["an exclude written apart", "grep -r KEY . --exclude .env"],
    ["an rg option with its own value", "rg --max-depth 2 .env docs"],
    ["a find in the current folder behind a runner", "timeout 10 find . -name .env"],
    ["a find behind env", "env FOO=1 find . -name .env"],
    ["a long rg option written apart", "rg --context 2 .env docs"],
    ["a colour option written apart", "rg --color never .env docs"],
    ["a long grep option written apart", "grep --after-context 3 .env README.md"],
    ["a file listing", "rg --files -g '.env*'"],
    ["a shell given a search for the name", "bash -c 'grep -rn .env docs'"],
    ["a heredoc closed by a backtick", "echo `cat <<'EOF'\ncat .env\nEOF`"],
  ])("allows %s", (_label, command) => {
    expect(bash(command).status).toBe(0);
  });
});

describe("guard-git hook: reading an env file with Read and Grep (#723)", () => {
  it.each([
    ["Read of .env", "Read", { file_path: "/work/app/.env" }],
    ["Read of .env.local", "Read", { file_path: "/work/app/.env.local" }],
    ["Grep of .env", "Grep", { pattern: "KEY", path: "/work/app/.env" }],
    ["Grep with a glob naming .env", "Grep", { pattern: "KEY", glob: ".env" }],
    ["Grep with a glob over the env files", "Grep", { pattern: "KEY", glob: "**/.env*" }],
    ["Grep with a suffix glob", "Grep", { pattern: "KEY", glob: "*.env" }],
    ["Grep with .env in a brace", "Grep", { pattern: "KEY", glob: "*.{ts,env}" }],
    ["Grep with a list of globs", "Grep", { pattern: "KEY", glob: "*.ts,.env" }],
  ])("refuses a %s", (_label, tool, toolInput) => {
    const result = call(tool, toolInput);
    expect([result.status, result.stderr]).toEqual(REFUSED);
  });

  it.each([
    ["Read of the example", "Read", { file_path: "/work/app/.env.example" }],
    ["Read of another file", "Read", { file_path: "/work/app/src/main.ts" }],
    ["Grep for the name", "Grep", { pattern: ".env", path: "/work/app" }],
    ["Grep of the example", "Grep", { pattern: "KEY", path: "/work/app/.env.example" }],
    ["Grep with another glob", "Grep", { pattern: "KEY", glob: "*.{ts,tsx}" }],
    ["Grep with a glob that leaves it out", "Grep", { pattern: "KEY", glob: "!.env" }],
  ])("allows a %s", (_label, tool, toolInput) => {
    expect(call(tool, toolInput).status).toBe(0);
  });

  it.each(["Bash", "Read", "Grep"])("is registered in .claude/settings.json for %s", (tool) => {
    const settings = JSON.parse(readFileSync(SETTINGS, "utf8"));
    expect(settings.hooks.PreToolUse).toContainEqual({
      matcher: expect.stringMatching(new RegExp(String.raw`(^|\|)${tool}(\||$)`)),
      hooks: [{ type: "command", command: expect.stringContaining("guard-git.mjs") }],
    });
  });
});
