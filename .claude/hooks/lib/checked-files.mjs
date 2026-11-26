// Which files the format and lint hooks act on: the Claude Code edit hook and the git pre-commit
// hook must agree, or a file passes on edit and is refused at commit.
export const FORMAT = new Set([
  ".ts",
  ".mts",
  ".cts",
  ".js",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".md",
  ".yml",
  ".yaml",
]);
export const LINT = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
