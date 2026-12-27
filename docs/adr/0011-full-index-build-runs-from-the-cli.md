---
status: accepted
date: 2026-11-25
---

# A full Index build runs from the command line

Amended by [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md)
(proposed): one writer is kept by a claim in the Index, not by a ported lock, and only the CLI downloads the
models.

Building the Index for a whole Library takes from minutes to hours. A tool call that long outlives client
timeouts, and a stdio server dies with the client that started it. The MCP Tasks extension is meant for
long work, but `@nestjs/mcp` 0.0.5 gives no way to register its handlers (issue #10; findings in
[claude-code-mastery-v3 `research/mcp-tasks-extension.md`](https://github.com/caelum29/claude-code-mastery-v3/blob/main/research/mcp-tasks-extension.md)).
So:

- **A full build runs from the CLI** (`npx calibre-mcp index build`), outside any MCP connection.
- **A tool refreshes the Index incrementally** (new and changed Books only), sends progress
  notifications, stops at a time limit, and can be called again to continue.
- **The status tool reports Index coverage**: how many Books are indexed, how many are stale or missing.
- **One writer at a time:** the Old server's index-busy lock is ported, so the CLI and a refresh never
  write the Index together.

Issue #10 revisits the Tasks extension once `@nestjs/mcp` can register it.
