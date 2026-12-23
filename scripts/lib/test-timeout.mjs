// The Vitest timeouts under load (#212): CALIBRE_MCP_TEST_TIMEOUT_MS raises the test and hook
// timeout together, so nobody edits vitest.config.ts by hand; unset, Vitest's defaults stay.
// `pnpm test` and `pnpm mutate` set it on a loaded machine through one shared choice (#281).

/** The variable `vitest.config.ts` reads and `pnpm test` and `pnpm mutate` set on a loaded machine. */
export const TEST_TIMEOUT_ENV = "CALIBRE_MCP_TEST_TIMEOUT_MS";

// Node's setTimeout fires after 1 ms past this, so a larger value would time every test out at once
const MAX_TIMEOUT_MS = 2_147_483_647;

/** The Vitest `testTimeout`/`hookTimeout` for the variable's value: none when unset; throws on an invalid one. */
export function testTimeouts(value) {
  // unset must not set hookTimeout: Vitest's default is 10 s, a single value would lower it
  if (value === undefined) return {};
  // a silent NaN or 0 would turn every timeout off or fail every test
  const ms = /^[1-9]\d*$/.test(value) ? Number(value) : Number.NaN;
  if (!(ms <= MAX_TIMEOUT_MS)) {
    throw new Error(
      `${TEST_TIMEOUT_ENV} must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT_MS}, got ${JSON.stringify(value)}`,
    );
  }
  return { testTimeout: ms, hookTimeout: ms };
}

// spawning tsx and Nest takes seconds, so the e2e tests keep this floor whatever the variable says
const E2E_MIN_TIMEOUT_MS = 30_000;

/** The e2e stdio tests' timeout for the variable's value: its test timeout, never below 30 s (#281). */
export function e2eTestTimeout(value) {
  return Math.max(E2E_MIN_TIMEOUT_MS, testTimeouts(value).testTimeout ?? 0);
}

/** The test timeout a loaded machine gets (#212). */
export const LOADED_TEST_TIMEOUT_MS = 60_000;
/** Above one runnable process per core, the 5 s Vitest default times converter and e2e tests out. */
export const MAX_LOAD_PER_CORE = 1;

/**
 * The load choice `pnpm test` and `pnpm mutate` share: null on an idle machine; on a loaded one, the
 * test-timeout env the caller did not set and the words for it (none when the caller set it).
 */
export function loadedTestTimeout({ load, cpus, env }) {
  // negated so that no CPU count (NaN) reads as an idle machine, not a loaded one
  if (!(load / cpus > MAX_LOAD_PER_CORE)) return null;
  // a value the caller set already fits this machine, or was chosen on purpose
  if (env[TEST_TIMEOUT_ENV] !== undefined) return { env: {}, parts: [] };
  return {
    env: { [TEST_TIMEOUT_ENV]: String(LOADED_TEST_TIMEOUT_MS) },
    parts: [`a ${LOADED_TEST_TIMEOUT_MS / 1000} s test timeout`],
  };
}

/** The one line a script prints when it raised timeouts for the load. */
export function loadLine(script, { load, cpus }, parts) {
  return `${script}: load ${load.toFixed(1)} on ${cpus} cores, running with ${parts.join(" and ")}\n`;
}

/** Outside CI, on a loaded machine, the env that raises the test timeout for `pnpm test` and the line saying so; else null. */
export function testLoadAware(context) {
  // CI keeps Vitest's defaults, so a slow test fails there the same on a busy runner and an idle one
  if (context.env.CI) return null;
  const loaded = loadedTestTimeout(context);
  if (loaded === null || loaded.parts.length === 0) return null;
  return { env: loaded.env, line: loadLine("test", context, loaded.parts) };
}

/** The env `pnpm test` adds to its child: the 60 s test timeout outside CI, else nothing. */
export function localTestTimeout({ env }) {
  throw new Error(`not implemented: localTestTimeout (CI=${env.CI})`);
}
