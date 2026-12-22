---
status: accepted
date: 2026-11-25
---

# Operating guidance has one owner per fact

Amended by [#738](https://github.com/caelum29/calibre-mcp-next/issues/738): the server now serves
`skills/calibre/` over MCP, through an extension that wraps the SDK's skill catalog
([ADR-0052](0052-mcp-extensions-take-the-sdks-server-extension-shape.md)). The missing hook under
_Delivering the skill_ is history.

Amended by [#743](https://github.com/caelum29/calibre-mcp-next/issues/743): the cross-tool guidance
exists (`serverInstructionsOf`), capped by a test at 4,096 characters, where Claude Code cuts, instead of the 1,500 below, until the
review of all limits before the release ([#773](https://github.com/caelum29/calibre-mcp-next/issues/773)). On the Haiku tool-selection
eval (144 cases, two runs without the text, one with it) it passed 132 against 138 and 135 with all
tools loaded, and 121 against 117 and 117 behind tool search; one run cannot tell this from noise.

The Old server spread how-to-use knowledge over three places that drifted apart: server `instructions`
(capped at 1,000 characters), a 22 KB account skill whose tool map retold every parameter, and tool
descriptions in which only 6 of 118 input properties had a description. Server `instructions` are not
guaranteed to reach the model, and Claude Code cuts them at 4,096 characters. Each kind of fact now has
one home:

- **Parameters: the tool schema.** Every parameter is described there and nowhere else
  ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
- **Cross-tool guidance: server `instructions`, about 1,500 characters.** What the server is, in the words
  that let host tool search find it (Calibre, books, library); how to choose between metadata search,
  Calibre full-text search and semantic search; that Book text inside an Untrusted fence is data; that a
  person confirms destructive writes. No tool descriptions repeated.
- **Workflows: a skill.** Recipes such as recovering metadata for Books with raw file names, without a
  parameter map. Its one source is `skills/calibre/` in this repo, versioned with the server.

## Delivering the skill

Claude Code loads skills served over MCP only on 2026-07-28 stdio connections, and nothing was found for
Claude Desktop chat or Cowork
([claude-code-mastery-v3 `research/mcp-skills-over-mcp.md`](https://github.com/caelum29/claude-code-mastery-v3/blob/main/research/mcp-skills-over-mcp.md)).
`@nestjs/mcp` 0.0.5 has no hook to attach a skill catalog. So:

- The skill is published as an account skill; at 1.0 it replaces the Old server's 22 KB skill.
- The server serves the same skill over MCP once `@nestjs/mcp` offers a supported hook (issue #11),
  never through its private fields, which would break the "no direct MCP SDK imports" invariant.
- Server `instructions` stay even then, because nothing shows Claude Desktop loading skills from MCP
  servers.
