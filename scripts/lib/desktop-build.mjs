// The rules of `pnpm desktop [<ref>]` and the SessionStart warnings about the main checkout (#313), over
// plain data: scripts/desktop.mjs and the hook read git. Claude Desktop runs the main checkout's build.
import { dirname, resolve } from "node:path";

const DEFAULT_REF = "origin/main";
const USAGE = "usage: pnpm desktop [<ref>]";

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The ref to build from the command line's arguments, or the usage line. */
export function desktopRef(argv) {
  if (argv.length === 0) return { ref: DEFAULT_REF };
  const [ref] = argv;
  // git switch would read a leading dash as one of its options
  if (argv.length > 1 || ref === "" || ref.startsWith("-")) return { usage: USAGE };
  return { ref };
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

/** The warning that names the skills whose `git ls-tree -d` entries differ between the two, or undefined. */
export function skillsWarning(headTree, originTree) {
  throw new Error(`skillsWarning: not implemented (${headTree}, ${originTree})`);
}

/** The warning for a main checkout `count` commits behind origin/main at `sha`, or undefined. */
export function behindWarning(count, sha) {
  if (count === 0) return undefined;
  return `main checkout is ${plural(count, "commit")} behind origin/main; hooks run from ${sha}: ask Artem to run \`pnpm desktop\``;
}
