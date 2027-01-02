// Whether a PR that changes Figures code carries the run of the Figures golden set (ADR-0058, #964). The open
// tier is skipped in CI, which has no book file, so the merge check asks for the result of `pnpm figures:golden`.
import { proseOf, sectionLines } from "./pr-body-check.mjs";

// a file of src/ with the word "figure" or "figures" in its path, the vocabulary of GLOSSARY.md. Code that changes
// what Figures are read from without that word, the PDF converter for one, is not caught.
const FIGURES_CODE = /^src\/.*\bfigures?\b/;
const SECTION = /^##[ \t]+figures golden set[ \t]*$/im;
const OPEN_TIER = /^Open tier: PASS\b/;
const LOCAL_TIER = /^Local tier: \d+ of \d+ Golden figures clean\b/;
const TABLE_ROW = /^\| \d+ \|/;

/** What `body` lacks of the golden run, when one of the PR's `files` is Figures code. */
export function goldenRunProblems(body, files) {
  const changed = files.find((file) => FIGURES_CODE.test(file));
  if (changed === undefined) return [];
  const lines = sectionLines(proseOf(body), SECTION);
  const holds = (form) => lines.some((line) => form.test(line));
  const lacks = (what) =>
    `${changed} is Figures code, and the body has no ${what} under \`## Figures golden set\`: run \`pnpm figures:golden\` on the Mac with FIGURES_LOCAL_TIER set and paste what it prints, outside a code block`;
  return [
    ...(holds(OPEN_TIER) ? [] : [lacks("`Open tier: PASS` line")]),
    ...(holds(LOCAL_TIER) && holds(TABLE_ROW) ? [] : [lacks("`Local tier:` line with its table")]),
  ];
}
