// The Vitest timeouts under load (#212): CALIBRE_MCP_TEST_TIMEOUT_MS raises the test and hook
// timeout together, so nobody edits vitest.config.ts by hand; unset, Vitest's defaults stay.

/** The variable `vitest.config.ts` reads and `pnpm mutate` sets on a loaded machine. */
export const TEST_TIMEOUT_ENV = "CALIBRE_MCP_TEST_TIMEOUT_MS";

/** The Vitest `testTimeout`/`hookTimeout` for the variable's value: none when unset; throws on an invalid one. */
export function testTimeouts(value) {
  throw new Error(`not implemented: ${TEST_TIMEOUT_ENV}=${value}`);
}
