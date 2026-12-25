// In a worktree `assets/test-library` is a symlink to the main checkout's Test library, so a
// recursive copy that keeps the link writes through to the real one (#834, seen on #499).
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../../.claude/hooks/guard-git.mjs");

function guard(command: string) {
  return spawnSync("node", [HOOK], { input: JSON.stringify({ tool_input: { command } }), encoding: "utf8" });
}

describe("guard-git hook: a copy of the Test library that keeps the symlink (#834)", () => {
  it.each([
    ["-R", 'cp -R assets/test-library "$D/test-library"'],
    ["-r", "cp -r ./assets/test-library /tmp/copy"],
    ["-a", "cp -a /Users/x/calibre-mcp-next/assets/test-library /tmp/copy"],
    ["-La, where -a wins over -L", "cp -La assets/test-library /tmp/copy"],
    ["-L then -P", "cp -R -L -P assets/test-library /tmp/copy"],
    ["-H, which is not -L", "cp -RH assets/test-library /tmp/copy"],
    ["a flag inside a cluster", "cp -vRp assets/test-library /tmp/copy"],
    ["a quoted source", 'cp -R "assets/test-library" x'],
    ["after &&", 'D=$(mktemp -d) && cp -R assets/test-library "$D/test-library"'],
    ["by the path of cp", "/bin/cp -R assets/test-library x"],
    ["after a reserved word and a runner", "if true; then command cp -R assets/test-library x; fi"],
    ["one of several sources", "cp -R assets/covers assets/test-library /tmp/copy"],
  ])("refuses %s", (_label, command) => {
    const result = guard(command);
    expect([result.status, result.stderr]).toEqual([2, expect.stringContaining("cp -RL assets/test-library ")]);
  });

  it.each([
    ["-RL", 'cp -RL assets/test-library "$D/test-library"'],
    ["-aL, where -L wins over -a", "cp -aL assets/test-library /tmp/copy"],
    ["-P then -L", "cp -R -P -L assets/test-library /tmp/copy"],
    ["a trailing slash", "cp -R assets/test-library/ /tmp/copy"],
    ["a trailing /.", "cp -a assets/test-library/. /tmp/copy"],
    ["a commit message naming it", 'git commit -m "docs: never cp -R assets/test-library"'],
    ["a heredoc body naming it", "cat > body.md <<'EOF'\ncp -R assets/test-library x\nEOF\ngit add body.md"],
    ["a non-recursive cp", "cp assets/test-library x"],
    ["a recursive copy of another folder", "cp -R assets/covers /tmp/copy"],
    ["a file inside the library", "cp -R assets/test-library/metadata.db /tmp/copy"],
    ["the library as the destination", "cp -R /tmp/fresh assets/test-library"],
  ])("allows %s", (_label, command) => {
    expect(guard(command).status).toBe(0);
  });
});
