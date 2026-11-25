import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // main.ts is exercised by the e2e test in a child process, which v8 coverage cannot see.
      exclude: ["src/main.ts"],
      reporter: ["text-summary"],
      // Ratchet: raise as coverage grows, never lower to land a change.
      thresholds: { statements: 90, branches: 70, functions: 90, lines: 90 },
    },
  },
});
