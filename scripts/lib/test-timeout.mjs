// The Vitest timeouts under load (#212): CALIBRE_MCP_TEST_TIMEOUT_MS raises the test and hook
// timeout together, so nobody edits vitest.config.ts by hand; unset, Vitest's defaults stay.

/** The variable `vitest.config.ts` reads and `pnpm mutate` sets on a loaded machine. */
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

/** The e2e stdio tests' timeout for the variable's value: its test timeout, never below 30 s (#281). */
export function e2eTestTimeout(value) {
  throw new Error(`not implemented: e2eTestTimeout(${value})`);
}

/** On a loaded machine, the env that raises the test timeout for `pnpm test` and the line saying so; else null. */
export function testLoadAware(context) {
  throw new Error(`not implemented: testLoadAware(${JSON.stringify(context)})`);
}
