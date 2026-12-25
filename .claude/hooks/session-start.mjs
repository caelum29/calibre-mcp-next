// SessionStart hook: a fresh clone or git worktree has no node_modules, and an older checkout may
// have one that differs from pnpm-lock.yaml. In both cases run the setup script (install the locked
// dependencies, link the Test library) before the agent runs any check. It also records the session
// in the worktree's lock and warns it when another live session works there (#264), when it works in
// the main checkout, Claude Desktop's build, or when that checkout is behind origin/main (#313) or
// holds other skills than it (#833).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isInstallCurrent } from "../../scripts/lib/install-current.mjs";
import { mainCheckoutWarnings } from "./lib/main-checkout.mjs";
import { holdWorktree } from "./lib/session-lock.mjs";
import { repoRoot } from "./lib/repo-root.mjs";

const input = JSON.parse(readFileSync(0, "utf8") || "{}");
const cwd = input.cwd ?? process.cwd();
const root = repoRoot(cwd, process.env.CLAUDE_PROJECT_DIR ?? cwd);

// stdout of a SessionStart hook goes into the session's context
if (typeof input.session_id === "string") {
  for (const other of holdWorktree(root, input.session_id)) {
    process.stdout.write(
      `This worktree is in use by session ${other.id} since ${other.since}: do not switch its branch or edit its files; tell Artem, a new session gets a worktree of its own.\n`,
    );
  }
}
for (const line of mainCheckoutWarnings(root)) process.stdout.write(`${line}\n`);
if (isInstallCurrent(root)) process.exit(0);

const setup = spawnSync("node", [join(root, "scripts", "worktree-setup.mjs")], {
  cwd: root,
  stdio: ["ignore", "inherit", "inherit"],
});
process.exit(setup.status === 0 ? 0 : 1);
