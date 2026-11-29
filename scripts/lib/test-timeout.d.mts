// Types for test-timeout.mjs, so the TypeScript tests and vitest.config.ts can import it without allowJs.

/** The variable `vitest.config.ts` reads and `pnpm mutate` sets on a loaded machine. */
export const TEST_TIMEOUT_ENV: "CALIBRE_MCP_TEST_TIMEOUT_MS";

/** Both Vitest timeouts, in milliseconds. */
export interface TestTimeouts {
  testTimeout: number;
  hookTimeout: number;
}

/** The Vitest `testTimeout`/`hookTimeout` for the variable's value: none when unset; throws on an invalid one. */
export function testTimeouts(value: string | undefined): TestTimeouts | Record<string, never>;
