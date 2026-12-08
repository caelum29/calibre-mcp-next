// The tool-selection eval's change filter (#25, #184, ADR-0008): a change runs the paid eval only when
// it can change what the model chooses from, the tools/list the server serves, or the eval itself. Tool
// descriptions import text from src/domain/ (limits, field lists), so no list of paths can say which
// files describe a tool: the filter compares the tools/list of the base with the head's instead.
import { isDeepStrictEqual } from "node:util";
import type { CatalogTool } from "./case.mjs";

/** Paths that run the eval whatever tools/list says. */
const ALWAYS_RUN: readonly RegExp[] = [
  /^eval\/tool-selection\//,
  /^scripts\/lib\/tool-eval\//,
  /^scripts\/tool-eval\.mts$/,
  // the base runs on this checkout's node_modules, so a patch of a dependency (the patched
  // @nestjs/mcp builds tools/list) would show the same on both sides; a dependency bump runs the
  // eval by hand (Artem, 2026-12-08: not on every package.json or lockfile change)
  /^patches\//,
];

/** The server's own code: outside it, tools/list cannot change. */
const SERVER_CODE = /^src\//;

/** Which side of a change a tools/list comes from: the merge-base, or this checkout. */
export type Side = "base" | "head";

/** A change since its base: the files it touches, and the tools/list each side serves. */
export interface ChangeSinceBase {
  files: readonly string[];
  toolsList: (side: Side) => Promise<readonly CatalogTool[]>;
}

/** Whether the change can change tool selection, so the paid eval should run. */
export async function changeNeedsEval({ files, toolsList }: ChangeSinceBase): Promise<boolean> {
  if (files.some((path) => ALWAYS_RUN.some((pattern) => pattern.test(path)))) return true;
  // docs, CI or tests only: no server to start, no base to build
  if (!files.some((path) => SERVER_CODE.test(path))) return false;
  const [base, head] = await Promise.all([toolsList("base"), toolsList("head")]);
  return !isDeepStrictEqual(base, head);
}
