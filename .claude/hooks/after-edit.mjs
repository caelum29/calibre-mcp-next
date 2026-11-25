// PostToolUse hook (Edit|Write|MultiEdit): format the edited file with oxfmt, then lint it with
// oxlint. Lint errors go back to the agent (exit 2) so it fixes them while the file is fresh,
// instead of meeting them later in `pnpm check` or CI.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, relative } from "node:path";

const FORMAT = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json", ".jsonc", ".md", ".yml", ".yaml"]);
const LINT = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
const input = JSON.parse(readFileSync(0, "utf8"));
const file = input.tool_input?.file_path;
const bin = (name) => join(root, "node_modules", ".bin", name);

const insideRepo = typeof file === "string" && !relative(root, file).startsWith("..");
if (!insideRepo || !existsSync(file) || !existsSync(bin("oxfmt"))) process.exit(0);

const ext = extname(file);
if (FORMAT.has(ext)) {
  // Ignored paths (vendored skills, the skills lock) match nothing, which is not an error here.
  spawnSync(bin("oxfmt"), ["--no-error-on-unmatched-pattern", file], { cwd: root });
}
if (LINT.has(ext)) {
  const lint = spawnSync(bin("oxlint"), [file], { cwd: root, encoding: "utf8" });
  if (lint.status !== 0) {
    process.stderr.write(
      `oxlint found problems in ${relative(root, file)}; fix them now:\n${lint.stdout}${lint.stderr}`,
    );
    process.exit(2);
  }
}
