// Toolsets (GLOSSARY: Toolset, ADR-0008, ADR-0024): the named groups of tools CALIBRE_MCP_TOOLSETS
// narrows tools/list to, for a client that loads every tool up front. Each tool class declares its
// own; `core` is never switched off. Pure.

/** Every Toolset, in the order calibre_status names them. */
export const TOOLSETS = ["core", "reading", "reader", "browse", "annotations", "curation", "trash", "write"] as const;

export type Toolset = (typeof TOOLSETS)[number];

/**
 * The Toolsets no tool declares yet; calibre_status shows them on but marks them so (decided with
 * Artem on 2026-12-08). `trash` waits for Write slice 2; the catalog check fails a stale entry.
 */
export const EMPTY_TOOLSETS: readonly Toolset[] = ["trash"];

/** Whether `value` names a Toolset, exactly as TOOLSETS spells it. */
export const isToolset = (value: unknown): value is Toolset =>
  typeof value === "string" && (TOOLSETS as readonly string[]).includes(value);
