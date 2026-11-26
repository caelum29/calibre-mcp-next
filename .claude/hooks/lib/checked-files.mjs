// Which files the format and lint hooks act on: the Claude Code edit hook and the git pre-commit
// hook must agree, or a file passes on edit and is refused at commit.
/** Extensions oxfmt formats. */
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
/** Extensions oxlint lints. */
export const LINT = new Set([".ts", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
