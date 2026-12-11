// The Deviation backtest's hard triggers (#587 decision 3): paths and a Frozen-test exception that send a
// PR to Artem whatever the classifier says. AGENTS.md, ADRs, skills and other scripts go to the classifier.
import { sectionLines } from "./body.mjs";

// a checker's CLI and its shared module count as the checker (merge-ready's module is merge-readiness)
const checker = (name) => new RegExp(String.raw`^scripts/(?:lib/)?${name}\.(?:mjs|d\.mts)$`);

/** Each path trigger's name and the files it fires on, in report order. */
const PATH_TRIGGERS = [
  [".github", /^\.github\//],
  [".githooks", /^\.githooks\//],
  [".claude/hooks", /^\.claude\/hooks\//],
  [".claude/settings", /^\.claude\/settings[^/]*\.json$/],
  ["deviation-classifier", /^\.claude\/agents\/deviation-classifier\.md$/],
  ["merge-ready", checker("merge-read(?:y|iness)")],
  ["pr-merge-check", checker("pr-merge-check")],
  ["pr-body-check", checker("pr-body-check")],
  ["frozen-check", checker("frozen-check")],
];
const FROZEN = "Frozen-test exception";
const NONE = /^none\.?$/i;

/** Whether `body` has a `## Frozen-test exception` section that says more than `none`. */
function hasFrozenException(body) {
  const lines = sectionLines(body, "frozen").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
  return lines.length > 0 && !(lines.length === 1 && NONE.test(lines[0]));
}

/** The hard triggers the PR's changed `files` and its `body` fire, each once, in a fixed order. */
export function hardTriggers(files, body) {
  const fired = PATH_TRIGGERS.flatMap(([name, path]) => (files.some((file) => path.test(file)) ? [name] : []));
  return hasFrozenException(body) ? [...fired, FROZEN] : fired;
}
