// Tool identity (#178; architecture review 2026-12-07, candidate 5): the names that point at a tool
// from outside its @Tool (its Toolset, a CursorKind) must be names the server registers. A renamed tool
// or a typo in CURSOR_KINDS compiles, so this check runs over the served catalog and the tool classes.
import { z } from "zod";
import { modelVisible } from "../../scripts/lib/tool-eval/server-tools.mjs";
import { isToolset, TOOLSETS, type Toolset } from "../../src/domain/kernel/toolset.js";
import type { ListedTool } from "./catalog-lint.js";

/** A tool provider class; its Toolset is a static `toolset` beside its @Tool. */
export type ToolClass = (abstract new (...args: never[]) => object) & {
  readonly prototype: object;
  readonly toolset?: unknown;
};

/** What the check compares: the tool classes, the served tools/list and the CursorKinds. */
export interface ToolIdentity {
  classes: readonly ToolClass[];
  listed: readonly Pick<ListedTool, "name" | "inputSchema">[];
  cursorKinds: readonly string[];
}

// Where @nestjs/mcp's decorators record a primitive on its method (mcp.constants.d.ts); not exported.
const MCP_PRIMITIVE_METADATA = "nestjs:mcp:primitive";

/** What @Tool records; a @Resource records another kind. */
const toolMetadata = z.object({
  kind: z.literal("tool"),
  options: z.object({ name: z.string().optional(), _meta: z.record(z.string(), z.unknown()).optional() }),
});

/** Each of a class's @Tool methods, with what its decorator recorded. */
function toolMethodsOf(cls: ToolClass) {
  const proto = cls.prototype;
  return Object.getOwnPropertyNames(proto).flatMap((key) => {
    const method: unknown = Object.getOwnPropertyDescriptor(proto, key)?.value;
    if (typeof method !== "function") return [];
    const meta = toolMetadata.safeParse(Reflect.getOwnMetadata(MCP_PRIMITIVE_METADATA, method));
    return meta.success ? [{ name: meta.data.options.name ?? key, options: meta.data.options }] : [];
  });
}

/** The tool names a class's @Tool methods register. */
export function toolNamesOf(cls: ToolClass): string[] {
  return toolMethodsOf(cls).map((tool) => tool.name);
}

/** The tool names of a class that a host does not show the model: the ones only the Widgets call (ADR-0012). */
export function appOnlyToolNamesOf(cls: ToolClass): string[] {
  return toolMethodsOf(cls)
    .filter(
      (tool) =>
        modelVisible([{ name: tool.name, inputSchema: { type: "object" }, _meta: tool.options._meta }]).length === 0,
    )
    .map((tool) => tool.name);
}

/** The tool names each Toolset holds, from the static `toolset` of each class; a Toolset with none is absent. */
export function toolsetMembers(classes: readonly ToolClass[]): Partial<Record<Toolset, string[]>> {
  const members: Partial<Record<Toolset, string[]>> = {};
  for (const cls of classes) {
    const names = toolNamesOf(cls);
    if (isToolset(cls.toolset) && names.length > 0) members[cls.toolset] = [...(members[cls.toolset] ?? []), ...names];
  }
  return members;
}

const hasCursorInput = (tool: Pick<ListedTool, "inputSchema">): boolean =>
  Object.hasOwn(tool.inputSchema.properties ?? {}, "cursor");

/** Every broken link between a tool name and what names it, one message each; empty when none. */
export function toolIdentityGaps({ classes, listed, cursorKinds }: ToolIdentity): string[] {
  const registered = new Set(listed.map((t) => t.name));
  const members = Object.entries(toolsetMembers(classes)).flatMap(([toolset, names]) =>
    names.map((name) => ({ toolset, name })),
  );
  const declared = new Set(members.map((m) => m.name));
  return [
    ...listed.filter((t) => !declared.has(t.name)).map((t) => `${t.name}: declares no Toolset`),
    ...members
      .filter((m) => !registered.has(m.name))
      .map((m) => `${m.name}: in Toolset ${m.toolset} but not a registered tool`),
    ...cursorKinds
      .filter((kind) => !registered.has(kind))
      .map((kind) => `CURSOR_KINDS: ${kind} is not a registered tool`),
    ...listed
      .filter((t) => hasCursorInput(t) && !cursorKinds.includes(t.name))
      .map((t) => `${t.name}: has a cursor input but no CursorKind`),
  ];
}

/** Where EMPTY_TOOLSETS disagrees with the Toolsets the classes declare; empty when it agrees. */
export function emptyToolsetGaps(classes: readonly ToolClass[], empty: readonly Toolset[]): string[] {
  const members = toolsetMembers(classes);
  return TOOLSETS.flatMap((toolset) => {
    const names = members[toolset] ?? [];
    if (empty.includes(toolset) && names.length > 0) {
      return [`${toolset}: in EMPTY_TOOLSETS but holds ${names.join(", ")}`];
    }
    if (!empty.includes(toolset) && names.length === 0) {
      return [`${toolset}: holds no tool but is not in EMPTY_TOOLSETS`];
    }
    return [];
  });
}
