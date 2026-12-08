// The rules of `pnpm desktop [<ref>]` and the SessionStart warnings about the main checkout (#313), over
// plain data: scripts/desktop.mjs and the hook read git. Claude Desktop runs the main checkout's build.

/** The ref to build from the command line's arguments, or the usage line. */
export function desktopRef(argv) {
  throw new Error(`not implemented: desktopRef(${argv.length} arguments)`);
}

/** The line that refuses a main checkout with uncommitted or untracked files, or undefined. */
export function dirtyRefusal(porcelain, main) {
  throw new Error(`not implemented: dirtyRefusal(${porcelain.length}, ${main})`);
}

/** Whether the working tree at `toplevel` is the main checkout of the git dir `commonDir`. */
export function isMainCheckout(toplevel, commonDir) {
  throw new Error(`not implemented: isMainCheckout(${toplevel}, ${commonDir})`);
}

/** The warning for a main checkout `count` commits behind origin/main at `sha`, or undefined. */
export function behindWarning(count, sha) {
  throw new Error(`not implemented: behindWarning(${count}, ${sha})`);
}
