// The tool-selection eval's path filter (#25, ADR-0008): a change runs the paid eval only when it
// can change what the model chooses from, the tools' names, descriptions and schemas, or the eval
// itself. Everything else (use-cases, adapters, docs) leaves tools/list as it was.
import type { CatalogTool } from "./case.mjs";

/** Paths that declare or describe a tool, or make up the eval. */
const TOOL_SURFACE: readonly RegExp[] = [
  // tool names, descriptions and schemas, with the kit their schemas share
  /^src\/tools\//,
  // which tools a Slice registers, and the McpModule config that lists them
  /^src\/(?:app|calibre-core|read|write)\.module\.ts$/,
  // the patched @nestjs/mcp builds the tools/list result
  /^patches\//,
  /^eval\/tool-selection\//,
  /^scripts\/lib\/tool-eval\//,
  /^scripts\/tool-eval\.mts$/,
];

/** Which side of a change a tools/list comes from: the merge-base, or this checkout. */
export type Side = "base" | "head";

/** A change since its base: the files it touches, and the tools/list each side serves. */
export interface ChangeSinceBase {
  files: readonly string[];
  toolsList(side: Side): Promise<readonly CatalogTool[]>;
}

/** Whether the change can change tool selection, so the paid eval should run. */
export async function changeNeedsEval(change: ChangeSinceBase): Promise<boolean> {
  throw new Error(`not implemented: ${change.files.length} files`);
}

/** Whether any changed path can change tool selection. */
export function touchesToolSurface(paths: readonly string[]): boolean {
  return paths.some((path) => TOOL_SURFACE.some((pattern) => pattern.test(path)));
}
