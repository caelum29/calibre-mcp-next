// The tool-selection eval's path filter (#25, ADR-0008): a change runs the paid eval only when it
// can change what the model chooses from, the tools' names, descriptions and schemas, or the eval
// itself. Everything else (use-cases, adapters, docs) leaves tools/list as it was.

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

/** Whether any changed path can change tool selection. */
export function touchesToolSurface(paths: readonly string[]): boolean {
  return paths.some((path) => TOOL_SURFACE.some((pattern) => pattern.test(path)));
}
