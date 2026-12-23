// Types for test-timeout.mjs, so the TypeScript tests and vitest.config.ts can import it without allowJs.

/** The variable `vitest.config.ts` reads and `pnpm test` and `pnpm mutate` set on a loaded machine. */
export const TEST_TIMEOUT_ENV: "CALIBRE_MCP_TEST_TIMEOUT_MS";

/** Both Vitest timeouts, in milliseconds. */
export interface TestTimeouts {
  testTimeout: number;
  hookTimeout: number;
}

/** The Vitest `testTimeout`/`hookTimeout` for the variable's value: none when unset; throws on an invalid one. */
export function testTimeouts(value: string | undefined): Partial<TestTimeouts>;

/** The e2e stdio tests' timeout for the variable's value: its test timeout, never below 30 s (#281). */
export function e2eTestTimeout(value: string | undefined): number;

/** The machine's load and the caller's env: 1-minute load average, CPU count, env. */
export interface TestLoadContext {
  load: number;
  cpus: number;
  env: Record<string, string | undefined>;
}

/** What `pnpm test` adds on a loaded machine: the child env and the line it prints. */
export interface TestLoadAwareRun {
  env: Record<string, string>;
  line: string;
}

/** Outside CI, on a loaded machine, the env that raises the test timeout for `pnpm test` and the line saying so; else null. */
export function testLoadAware(context: TestLoadContext): TestLoadAwareRun | null;

/** The env `pnpm test` adds to its child: the 60 s test timeout outside CI, else nothing. */
export function localTestTimeout(context: { env: Record<string, string | undefined> }): Record<string, string>;
