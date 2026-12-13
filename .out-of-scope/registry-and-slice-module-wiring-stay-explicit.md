# One tool registry list and explicit Slice module wiring

The tool registry (`src/tools/pipeline/registry.ts`) stays one explicitly ordered list of tool provider
classes, and the Slice modules and `calibre-core.module.ts` keep listing each use-case binding and port
binding by hand. The project does not generate the registry from a glob or an index, does not split it
per Slice file, and does not move the bindings out of the composition roots to cut the number of files a
new tool touches
([ADR-0019](../docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md),
[ADR-0021](../docs/adr/0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)).

## Why this is out of scope

Measured on main @ `616ebe6` on 2026-12-13, after #554 had merged (PR #563). The counts are first-parent
PRs since 2026-11-25; "open at once" compares `created_at` to `merged_at` pairwise.

- **The files did not collide.** `registry.ts` was changed by 14 PRs and none was open at the same time
  as another of the 14. Across the seven files (`registry.ts`, `test/app-module.test.ts`, the Read,
  Write and Curation modules, `calibre-core.module.ts`, `app.module.ts`) 36 merged PRs changed at least
  one, and the only 9 pairs open at once are among #86 to #97, the overnight wave of 2026-11-26, before
  the working rule against parallel tickets that share a `src/` module. Since #563 there were 23
  merges: none changed `registry.ts` or `test/app-module.test.ts`, two changed a Slice module (#582,
  #597), none added a tool.
- **A conflict is cheap.** A new tool adds one import line and one array line to the registry, and one
  binding to its Slice module. The only judgement is the position in `tools/list` order, and that
  order is behaviour: `@nestjs/mcp` lists tools in provider discovery order, so a glob or generated
  index would need an explicit order anyway.
- **The bindings are meant to be seen.** ADR-0019 and ADR-0021 keep each use-case's ports in its Slice
  module so the wiring shows which use-case needs what; spreading them over files would hide it.
- **The part worth doing was the test, not the structure.** `test/app-module.test.ts` held a hard-coded
  list of tool names and counts that 10 of the 14 registry PRs edited only to append a name or a
  number. Deriving them from the registry is a small test change, not a restructure (#553, Q3).

## Reopen if

- Two PRs that change `src/tools/pipeline/registry.ts` or the same Slice module are open at once and
  conflict in that file, twice within one month.
- Tools are added by several tickets at once on a regular basis (the working rule against parallel
  tickets that share a `src/` module no longer holds).

## Prior requests

- #553: "Grill: tool registry, Slice modules and app-module test collect every new tool in one place"
