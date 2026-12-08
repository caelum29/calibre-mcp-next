// Tool identity (#178; architecture review 2026-12-07, candidate 5): the names that point at a tool
// from outside its @Tool (its Toolset, a CursorKind) must be names the server registers. A renamed tool
// or a typo in CURSOR_KINDS compiles, so this check runs over the served catalog and the tool classes.
import type { ListedTool } from "./catalog-lint.js";

/** A tool provider class; its Toolset is a static `toolset` beside its @Tool. */
export type ToolClass = abstract new (...args: never[]) => object;

/** What the check compares: the tool classes, the served tools/list and the CursorKinds. */
export interface ToolIdentity {
  classes: readonly ToolClass[];
  listed: readonly Pick<ListedTool, "name" | "inputSchema">[];
  cursorKinds: readonly string[];
}

/** The tool names each Toolset holds, from the static `toolset` of each class. */
export function toolsetMembers(classes: readonly ToolClass[]): Record<string, string[]> {
  throw new Error(`not implemented: toolsetMembers of ${classes.length} classes`);
}

/** Every broken link between a tool name and what names it, one message each; empty when none. */
export function toolIdentityGaps(identity: ToolIdentity): string[] {
  throw new Error(`not implemented: toolIdentityGaps of ${identity.listed.length} tools`);
}
