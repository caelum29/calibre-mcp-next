// The rules of `pnpm desktop` and the SessionStart warnings about the main checkout (#313), over plain
// data that scripts/desktop.mjs and the hook read. Claude Desktop runs the main checkout's build.
import { basename, dirname, resolve } from "node:path";
import { mergeVerdict } from "./worktree-clean.mjs";

const DEFAULT_REF = "origin/main";
const USAGE = "usage: pnpm desktop [<ref>]";
const AFTER_MERGE = "--after-merge";
const SHORT_SHA = 7;

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The ref to build from the command line's arguments, or the usage line. */
export function desktopRef(argv) {
  if (argv.length === 0) return { ref: DEFAULT_REF };
  const [ref] = argv;
  if (argv.length === 1 && ref === AFTER_MERGE) return { ref: DEFAULT_REF, afterMerge: true };
  // git switch would read a leading dash as one of its options
  if (argv.length > 1 || ref === "" || ref.startsWith("-")) return { usage: USAGE };
  return { ref };
}

/** The one line of an after-merge build that did not run. */
export const skippedLine = (reason) => `pnpm desktop: skipped: ${reason}`;

/** Why this worktree stops an after-merge build, or undefined. */
function unfinishedReason({ name, branch, current, unreadable, dirty, liveSessions, merge }) {
  if (current) return undefined;
  const worktree = `${name} (${branch ?? "detached"})`;
  if (unreadable !== undefined) return `could not read ${worktree}: ${unreadable}`;
  // a finished session's process stays alive after its PR merges, so a live process alone does not count
  if (liveSessions.length === 0) return undefined;
  if (dirty) return `${worktree} has a live session and uncommitted or untracked files`;
  const { verdict, reason } = mergeVerdict(merge);
  if (verdict === "remove") return undefined;
  return `${worktree} has a live session and commits not shown to be on main (${reason})`;
}

/** Why the main checkout may hold a build somebody is checking by hand, or undefined. */
function handCheckReason({ unreadable, sha, evidence }) {
  if (unreadable !== undefined) return `could not read the main checkout: ${unreadable}`;
  if (evidence.by === "main") return undefined;
  const holds = `the main checkout holds ${sha.slice(0, SHORT_SHA)}, which is not on origin/main`;
  if (evidence.by === "github-failed") return `${holds}, and GitHub could not be asked: ${evidence.reason}`;
  if (evidence.pulls.some((pull) => pull.merged_at !== null)) return undefined;
  // an open PR's branch and a prototype branch with no PR alike
  return `${holds} and in no merged PR: a build under a hand check`;
}

/** The line that says why `--after-merge` must not build, or undefined. */
export function skipReason(worktrees, main) {
  const reason = worktrees.map((worktree) => unfinishedReason(worktree)).find(Boolean) ?? handCheckReason(main);
  return reason === undefined ? undefined : skippedLine(reason);
}

/** The line that refuses a main checkout with uncommitted or untracked files, or undefined. */
export function dirtyRefusal(porcelain, main) {
  const paths = porcelain.split("\n").filter((line) => line !== "").length;
  if (paths === 0) return undefined;
  return `pnpm desktop: ${main} has ${plural(paths, "uncommitted or untracked path")}; commit or remove them there first. Nothing was fetched or switched.`;
}

/** Whether the working tree at `toplevel` is the main checkout of the git dir `commonDir`. */
export function isMainCheckout(toplevel, commonDir) {
  return resolve(toplevel) === dirname(resolve(commonDir));
}

/** The SessionStart line for a session whose working tree is the main checkout itself. */
export const MAIN_CHECKOUT_WARNING = "This folder is Claude Desktop's build; work in a worktree.";

/** Skill folder name to tree sha, from `git ls-tree -d <rev> .claude/skills/`. */
function skillTrees(lsTree) {
  const entries = lsTree.split("\n").filter((line) => line !== "");
  return new Map(
    entries.map((line) => {
      const [meta, path] = line.split("\t");
      return [basename(path), meta.split(" ")[2]];
    }),
  );
}

/** The warning that names the skills whose `git ls-tree -d` entries differ between the two, or undefined. */
export function skillsWarning(headTree, originTree) {
  const head = skillTrees(headTree);
  const origin = skillTrees(originTree);
  const differing = [...new Set([...head.keys(), ...origin.keys()])]
    .filter((name) => head.get(name) !== origin.get(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      if (!head.has(name)) return `${name} (added)`;
      return `${name} (${origin.has(name) ? "changed" : "removed"})`;
    });
  if (differing.length === 0) return undefined;
  // Claude Code loads a skill from the main checkout, so the session's own copy is the current one
  return `skills in the main checkout differ from origin/main: ${differing.join(", ")}. Read each from your worktree's .claude/skills/<name>/ with the Read tool, once the worktree is on a fresh origin/main, not the copy the Skill tool loads; do not use a removed one.`;
}

/** The warning for a main checkout `count` commits behind origin/main at `sha`, or undefined. */
export function behindWarning(count, sha) {
  if (count === 0) return undefined;
  return `main checkout is ${plural(count, "commit")} behind origin/main; hooks and skills run from ${sha}: ask Artem to run \`pnpm desktop\``;
}
