// The Vitest timeouts under load (#212): CALIBRE_MCP_TEST_TIMEOUT_MS raises the test and hook
// timeout together, so nobody edits vitest.config.ts by hand; unset, Vitest's defaults stay.

/** The variable `vitest.config.ts` reads and `pnpm mutate` sets on a loaded machine. */
export const TEST_TIMEOUT_ENV = "CALIBRE_MCP_TEST_TIMEOUT_MS";

/** The Vitest `testTimeout`/`hookTimeout` for the variable's value: none when unset; throws on an invalid one. */
export function testTimeouts(value) {
  // unset must not set hookTimeout: Vitest's default is 10 s, a single value would lower it
  if (value === undefined) return {};
  // a silent NaN or 0 would turn every timeout off or fail every test
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(
      `${TEST_TIMEOUT_ENV} must be a positive whole number of milliseconds, got ${JSON.stringify(value)}`,
    );
  }
  const ms = Number(value);
  return { testTimeout: ms, hookTimeout: ms };
}
