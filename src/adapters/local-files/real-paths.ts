// Real paths for the LocalFiles adapter (#33, #571): a path counts as inside an Add root only by
// where it really is, links resolved, so `..` and a link out of a root never pass the check.
import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";

/** The real path, or undefined when nothing is there. */
export async function realPathOf(path: string): Promise<string | undefined> {
  try {
    return await realpath(resolve(path));
  } catch {
    return undefined;
  }
}

/** The roots' real paths; a root that does not exist contains nothing, so it is left out. */
export async function realRootsOf(roots: readonly string[]): Promise<string[]> {
  return (await Promise.all(roots.map(realPathOf))).filter((root) => root !== undefined);
}

/** Whether `real` is inside one of `realRoots`; with `orRoot`, a root itself counts too. */
export function isInside(real: string, realRoots: readonly string[], orRoot = false): boolean {
  return realRoots.some((root) => real.startsWith(root + sep) || (orRoot && real === root));
}
