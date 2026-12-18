// The Skills extension (SEP-2640): serves this repo's skills/ folder over MCP (#738, ADR-0013). The
// SDK's SkillCatalog has attach() but no setup(), so it cannot be listed as an extension itself.
// Exit: once the SDK's skills extension has its own setup (typescript-sdk#3066), put the catalog in
// the registry list and delete this wrapper.
import { Logger } from "@nestjs/common";
import type { ServerExtension } from "@modelcontextprotocol/server";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";

/** The wrapper's own id: the SDK refuses a second use of the skills id, which the catalog sets itself. */
const WRAPPER_ID = "io.github.caelum29/skills";

// the same three levels up from src/tools/extensions/ and from dist/tools/extensions/
const SKILLS_DIR = `${import.meta.dirname}/../../../skills`;

async function load(root: string): Promise<SkillCatalog> {
  const log = new Logger("Skills");
  try {
    // strict: a skill the catalog would skip is a packaging bug, never something to serve without
    const catalog = await loadSkills(root, {
      strict: true,
      onWarning: (warning) => log.warn(`${warning.path}: ${warning.message}`),
    });
    if (catalog.entries.length === 0) throw new Error("no folder in it holds a SKILL.md");
    return catalog;
  } catch (error) {
    throw new Error(`cannot serve the skills in ${root}: ${String(error)}`, { cause: error });
  }
}

/** Serves the skills under `root`, this repo's by default, on every server instance it is set up on. */
export function skillsExtension(root: string = SKILLS_DIR): ServerExtension {
  // loaded on the first connection, once: every server instance attaches the same catalog
  let catalog: Promise<SkillCatalog> | undefined;
  return {
    id: WRAPPER_ID,
    setup: async (ctx) => {
      catalog ??= load(root);
      (await catalog).attach(ctx.mcp);
    },
  };
}
