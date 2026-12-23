// `pnpm test` (and so `pnpm check` and the Stop hook): `vitest run` with every argument passed on.
// Outside CI, with CALIBRE_MCP_TEST_TIMEOUT_MS unset, it sets the 60 s test timeout whatever the
// load (#774).
import { spawnSync } from "node:child_process";
import { localTestTimeout } from "./lib/test-timeout.mjs";

const run = spawnSync("vitest", ["run", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ...localTestTimeout({ env: process.env }) },
});
if (run.error) process.stderr.write(`test: cannot start vitest (run it as \`pnpm test\`): ${run.error.message}\n`);
process.exitCode = run.status ?? 1;
