// The merge policy (ADR-0048): a PR that touches only soft paths and leaves at most MAX_AUTO_DECIDED Deviations
// undecided may merge without Artem's word on them. The paths say how serious a change is, never the PR's
// own text. Shared by the merge-gate workflow, merge-ready and guard-git, so all three agree.
import {
  DEVIATIONS,
  FROZEN_EXCEPTION,
  listItems,
  NONE,
  proseOf,
  sectionLines,
  signedByArtem,
} from "./pr-body-check.mjs";

/** How many undecided Deviations the policy decides ("as built") itself; Artem decides more than that. */
export const MAX_AUTO_DECIDED = 3;

// the first match names the reason, so the specific rows come before the root-files row
const HARD_PATHS = [
  [/^\.github\//, "CI and repo settings"],
  [/^\.githooks\//, "git hooks"],
  [/^\.claude\//, "agent hooks, skills and settings"],
  // a list of checker files kept missing the next gate (#345), so every script is hard
  [/^scripts\//, "scripts, where the merge checkers live"],
  [/^patches\//, "dependency patches"],
  [/^src\/tools\//, "the tool catalog and its wire names"],
  [/^src\/domain\/kernel\/error-codes\.ts$/, "error codes"],
  [/^eval\//, "the tool-selection eval"],
  [/^docs\/(?:adr|agents)\//, "decisions and instructions"],
  [/^\.out-of-scope\//, "decisions and instructions"],
  [/(?:^|\/)(?:AGENTS|CLAUDE|GLOSSARY|CODING_STANDARDS)\.md$/, "decisions and instructions"],
  [/^(?!README\.md$)[^/]+$/, "root files: dependencies, toolchain and settings"],
];

/** Whether Artem signed the Deviation: `Decided by Artem <YYYY-MM-DD>: …` inside its bullet. */
export const DECIDED = signedByArtem("Decided");

/** The Deviations the body lists; a `none` bullet is none. */
export const deviationsOf = (body) =>
  listItems(sectionLines(proseOf(body), DEVIATIONS)).filter(({ text }) => !NONE.test(text.trim()));

/** Why `file` is a hard path, or undefined for a soft one. */
function hardReason(file) {
  return HARD_PATHS.find(([pattern]) => pattern.test(file))?.[1];
}

/**
 * Whether a PR that changes `files` (every path, with the old name of a rename) and has `body` may merge
 * without Artem's word on its Deviations: `reasons` say why not; `autoDecided` are the bullets the policy decides.
 */
export function mergePolicy({ files, body }) {
  if (files.length === 0) {
    return { allowed: false, reasons: ["the PR lists no changed files, so nothing was checked"], autoDecided: [] };
  }
  const reasons = [...new Set(files)].flatMap((file) => {
    const why = hardReason(file);
    return why === undefined ? [] : [`${file} (${why})`];
  });
  if (FROZEN_EXCEPTION.test(proseOf(body))) {
    reasons.push("`## Frozen-test exception` holds an approval that Artem re-reads at merge");
  }
  const undecided = deviationsOf(body).filter(({ text }) => !DECIDED.test(text));
  if (undecided.length > MAX_AUTO_DECIDED) {
    reasons.push(`${undecided.length} Deviations are undecided, more than ${MAX_AUTO_DECIDED}: Artem decides them`);
  }
  if (reasons.length > 0) return { allowed: false, reasons, autoDecided: [] };
  return { allowed: true, reasons, autoDecided: undecided.map(({ bullet }) => bullet) };
}
