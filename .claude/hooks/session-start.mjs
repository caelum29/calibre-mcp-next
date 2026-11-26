// SessionStart hook: a fresh clone or git worktree has no node_modules, and an older checkout may
// have one that differs from pnpm-lock.yaml. In both cases run the setup script (install the locked
// dependencies, link the Test library) before the agent runs any check. Otherwise do nothing.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isInstallCurrent } from "../../scripts/lib/install-current.mjs";
import { repoRoot } from "./lib/repo-root.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const cwd = input.cwd ?? process.cwd();
const root = repoRoot(cwd, process.env.CLAUDE_PROJECT_DIR ?? cwd);
if (isInstallCurrent(root)) process.exit(0);

const setup = spawnSync("node", [join(root, "scripts", "worktree-setup.mjs")], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit"],
});
process.exit(setup.status === 0 ? 0 : 1);
