// Oxlint: the @cloudflare/oxlint-config preset plus this repo's guard rails. Size and complexity
// limits are errors from the first commit, so they never pile up as warnings.
import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, "dist/**", "coverage/**"],
  rules: {
    // stdout is the JSON-RPC stream on stdio; log through src/logging.ts (stderr).
    "no-console": "error",
    complexity: ["error", 15],
    "max-depth": ["error", 3],
    "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
    "max-params": ["error", 3],
    "typescript/array-type": ["error", { default: "array" }],
    curly: ["error", "multi-line"],
    "import/consistent-type-specifier-style": "off",
  },
  overrides: [
    {
      files: ["test/**/*.ts", "vitest.config.ts"],
      rules: { "max-lines": "off", "quality/no-object-parameters": "off" },
    },
    // Entry module: the process stays alive on the stdio pipe; no top-level await needed.
    { files: ["src/main.ts"], rules: { "unicorn/prefer-top-level-await": "off" } },
  ],
});
