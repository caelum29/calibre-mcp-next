---
status: accepted
date: 2026-12-11
---

# Use-cases name the Content Server methods they call

Decided with Artem on 2026-12-11, grilling [#591](https://github.com/caelum29/calibre-mcp-next/issues/591).

Amends the last bullet of [ADR-0046](0046-content-server-port-stays-one-and-its-parts-split-by-capability.md),
"A use-case may narrow its `server` with `Pick<ContentServer, …>` … with no architecture test and no
sweep". In the three weeks after ADR-0046 that rule narrowed no use-case: 22 files in `src/app/`
still took the whole port, so a reader could not see which methods a use-case needs, and a fake or a
port change could not tell which use-cases it touched.

## Decision

- **Each use-case file declares one non-exported local alias**, `type <Name>Server = Pick<ContentServer, "…">`,
  with exactly the methods the file calls. Its `ports` type and every helper that takes the server use
  that alias.
- **No shared names go into `ports/content-server.ts`**: option B of ADR-0046 stays rejected.
- **An architecture test keeps it so.** In `src/app/*.ts` outside `ports/`, the name `ContentServer`
  may appear only as the first argument of `Pick<ContentServer, …>` and in `import type`. There is no
  exemption list: a use-case that calls many methods lists them.
- **Nothing else changes**: the port, the `CONTENT_SERVER` token, the Slice modules and
  `FakeContentServer` stay as ADR-0046 left them.
