import { defineConfig } from "vitest/config";
import { TEST_TIMEOUT_ENV, testTimeouts } from "./scripts/lib/test-timeout.mjs";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // Under load, CALIBRE_MCP_TEST_TIMEOUT_MS raises both timeouts; unset keeps Vitest's defaults (#212).
    ...testTimeouts(process.env[TEST_TIMEOUT_ENV]),
    // A temp Data directory for every test file: no test writes into the real home (#69).
    setupFiles: ["test/setup/temp-data-dir.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // main.ts is exercised by the e2e test in a child process, which v8 coverage cannot see.
      exclude: ["src/main.ts"],
      reporter: ["text-summary"],
      // Ratchet: raise as coverage grows, never lower to land a change.
      thresholds: { statements: 97, branches: 94, functions: 98, lines: 99 },
    },
  },
});
