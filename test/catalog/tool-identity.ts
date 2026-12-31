// Tool identity (#178): a CursorKind points at a tool from outside its @Tool, and a renamed tool or a
// typo in CURSOR_KINDS compiles, so this check runs over the served catalog. Reads tool names off classes.
import { z } from "zod";
import type { ListedTool } from "./catalog-lint.js";

/** A tool provider class. */
export type ToolClass = (abstract new (...args: never[]) => object) & {
  readonly prototype: object;
};

/** What the check compares: the served tools/list and the CursorKinds. */
export interface ToolIdentity {
  listed: readonly Pick<ListedTool, "name" | "inputSchema">[];
  cursorKinds: readonly string[];
}

// Where @nestjs/mcp's decorators record a primitive on its method (mcp.constants.d.ts); not exported.
const MCP_PRIMITIVE_METADATA = "nestjs:mcp:primitive";

/** What @Tool records; a @Resource records another kind. */
const toolMetadata = z.object({
  kind: z.literal("tool"),
  options: z.object({ name: z.string().optional() }),
});

/** The tool names a class's @Tool methods register. */
export function toolNamesOf(cls: ToolClass): string[] {
  const proto = cls.prototype;
  return Object.getOwnPropertyNames(proto).flatMap((key) => {
    const method: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
    if (typeof method !== "function") return [];
    const meta = toolMetadata.safeParse(Reflect.getOwnMetadata(MCP_PRIMITIVE_METADATA, method));
    return meta.success ? [meta.data.options.name ?? key] : [];
  });
}

const hasCursorInput = (tool: Pick<ListedTool, "inputSchema">): boolean =>
  Object.hasOwn(tool.inputSchema.properties ?? {}, "cursor");

/** Every broken link between a tool name and its CursorKind, one message each; empty when none. */
export function toolIdentityGaps({ listed, cursorKinds }: ToolIdentity): string[] {
  const registered = new Set(listed.map((t) => t.name));
  return [
    ...cursorKinds
      .filter((kind) => !registered.has(kind))
      .map((kind) => `CURSOR_KINDS: ${kind} is not a registered tool`),
    ...listed
      .filter((t) => hasCursorInput(t) && !cursorKinds.includes(t.name))
      .map((t) => `${t.name}: has a cursor input but no CursorKind`),
  ];
}
