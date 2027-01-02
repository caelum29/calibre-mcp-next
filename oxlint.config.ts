// Oxlint: the @cloudflare/oxlint-config preset plus this repo's guard rails. Size and complexity
// limits are errors from the first commit, so they never pile up as warnings.
import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    "dist/**",
    "coverage/**",
    "assets/**",
    ".claude/worktrees/**",
    // browser JS of the Widget views, ported from calibre-mcp and run in the host's iframe, not in Node (#24)
    "src/tools/widgets/views/**",
  ],
  rules: {
    // stdout is the JSON-RPC stream on stdio; log with Nest's Logger, which src/adapters/log/jsonl-log.ts writes to stderr.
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
      // Snowball 3.2.0's generated JavaScript, vendored and never edited, so an update stays a copy (#985).
      files: ["src/adapters/matching/snowball/**/*.ts"],
      rules: {
        // one generated file of deep functions: splitting it would end the copy-only update (#946, Q9)
        "max-lines": "off",
        complexity: "off",
        // the generator's own style
        curly: "off",
        "prefer-const": "off",
        // console.assert writes to stderr, so the JSON-RPC stream on stdout stays clean
        "no-console": "off",
        // untyped JavaScript under @ts-nocheck
        "typescript/ban-ts-comment": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
        "typescript/unbound-method": "off",
      },
    },
    {
      files: ["test/**/*.ts", "vitest.config.ts"],
      rules: {
        "max-lines": "off",
        "quality/no-object-parameters": "off",
        // fast-check 5 has no default export, so tests take it as `import * as fc`.
        "import/no-namespace": ["error", { ignore: ["fast-check"] }],
      },
    },
  ],
});
