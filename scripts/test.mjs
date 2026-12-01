// `pnpm test` (and so `pnpm check` and the Stop hook): `vitest run` with every argument passed on. On a
// loaded machine outside CI, with CALIBRE_MCP_TEST_TIMEOUT_MS unset, it sets the same test timeout as
// `pnpm mutate` and prints one line saying so (#281).
import { spawnSync } from "node:child_process";
import { cpus, loadavg } from "node:os";
import { testLoadAware } from "./lib/test-timeout.mjs";

const loaded = testLoadAware({ load: loadavg()[0], cpus: cpus().length, env: process.env });
if (loaded) process.stdout.write(loaded.line);
const run = spawnSync("vitest", ["run", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ...loaded?.env },
});
if (run.error) process.stderr.write(`test: cannot start vitest (run it as \`pnpm test\`): ${run.error.message}\n`);
process.exitCode = run.status ?? 1;
