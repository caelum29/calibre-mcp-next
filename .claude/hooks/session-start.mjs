// SessionStart hook: a fresh Claude Code cloud session starts from a bare clone, so install the
// locked dependencies before the agent runs any check. Local sessions are left alone.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
if (process.env.CLAUDE_CODE_REMOTE !== "true" || existsSync(join(root, "node_modules"))) process.exit(0);

const install = spawnSync("pnpm", ["install", "--frozen-lockfile"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});
process.exit(install.status === 0 ? 0 : 1);
