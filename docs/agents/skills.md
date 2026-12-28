# Agent skills

Skills in `.claude/skills/` are vendored copies, except `nestjs-mcp` and `run-ticket`, which are
ours. The repo links no skill that a dependency ships: the answers to pnpm's question are under
`permissions` in `pnpm-workspace.yaml`, and pnpm's `approve <pkg>` command, run in a terminal, approves one; a linked skill is a symlink that Stryker cannot copy, so `pnpm mutate` fails (#693). A refresh of the
vendored ones is its own PR:

- **Matt Pocock's engineering flow** (`mattpocock/skills`, commit per skill in `skills-lock.json`).
  `/ask-matt` routes to the right one. Refresh: `npx skills@latest add mattpocock/skills -a
  claude-code --copy -y -s <names from skills-lock.json>`.
- **Official NestJS skills** `nestjs` and `nestjs-testing` (version in each `.nestjs-skills`).
  Refresh: `npx @nestjs/skills@latest add --agent claude nestjs nestjs-testing`. They target HTTP
  apps built with decorator metadata; here the root invariants win: explicit `@Inject(TOKEN)` under
  tsx, and logs on stderr only. Current Nest docs: https://docs.nestjs.com/llms.txt; `@nestjs/mcp`
  is newer than your training data, so read https://docs.nestjs.com/mcp/overview.md and the installed package's types over
  memory.
- **Our own `nestjs-mcp`**: `@nestjs/mcp` at the pinned version (tool options, results, modules,
  testing, limits), each claim checked against the installed package. Edit it in place; a PR that
  bumps `@nestjs/mcp` re-checks it.
- **Our own `run-ticket`** (#555): the whole ticket flow, model-invoked because the vendored
  `implement` is user-only (#531). Edit it in place. Its "Pruning" section says when to drop it.

**Locally extended pages.** `docs/agents/issue-tracker.md` is the `setup-matt-pocock-skills`
template plus lines of ours (the "Characterization criterion", "Old code", "Grilling on a map's topic" and "Search before you ask" rules). Rerunning that skill
overwrites it, so a refresh carries the local lines over; `test/agents-md.test.ts` lists them.

**The repo's copy wins.** The source is `.claude/skills/` in this repo. A personal copy with the
same name (an account skill on claude.ai, `~/.claude/skills/`) may be older and describe another
layout (`CONTEXT.md` instead of `GLOSSARY.md`), so a session uses this repo's copy. Artem keeps
the account copies of the vendored skills turned off (#137 Q11). A cloud session that clones
several repos lists each repo's skills under a prefix; call this repo's as
`/calibre-mcp-next:<skill>`.
