// Types for desktop-build.mjs, so the TypeScript tests can import it without allowJs.

/** The ref `pnpm desktop` builds, or the usage line for a command line it refuses. */
export type DesktopRef = { ref: string } | { usage: string };

/** The ref to build from the command line's arguments, or the usage line. */
export function desktopRef(argv: readonly string[]): DesktopRef;

/** The line that refuses a main checkout with uncommitted or untracked files, or undefined. */
export function dirtyRefusal(porcelain: string, main: string): string | undefined;

/** Whether the working tree at `toplevel` is the main checkout of the git dir `commonDir`. */
export function isMainCheckout(toplevel: string, commonDir: string): boolean;

/** The SessionStart line for a session whose working tree is the main checkout itself. */
export const MAIN_CHECKOUT_WARNING: string;

/** The warning for a main checkout `count` commits behind origin/main at `sha`, or undefined. */
export function behindWarning(count: number, sha: string): string | undefined;

/** The warning that names the skills whose `git ls-tree -d` entries differ between the two, or undefined. */
export function skillsWarning(headTree: string, originTree: string): string | undefined;
