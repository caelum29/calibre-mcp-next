# AGENTS.md — calibre-mcp-next

From-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp) (read-only reference:
port ideas, not code wholesale). Target: MCP protocol **2026-07-28** on the TypeScript SDK v2
(`@modelcontextprotocol/server`), Node ≥ 22, stdio transport.

## Layers

```
src/domain/    pure types + logic. Imports domain only; no node:, no packages.
src/app/       use-cases over domain + ports (src/app/ports.ts). No adapters, no MCP.
src/tools/     SDK-free tool descriptors (raw Zod shapes, ToolResult mirror). No adapters.
src/adapters/  implement ports (Calibre Content Server, calibredb, filesystem, process).
src/server.ts  composition root + registration seam: the only module that imports the SDK
               besides src/main.ts, wraps raw shapes in z.object(), catches stray throws.
src/main.ts    process entry: serveStdio(factory). Nothing else.
src/logging.ts stderr JSON-lines logger.
```

`test/architecture.test.ts` enforces these directions; its failure messages name the fix. Add a
new top-level module to its `LAYER_OF` table on purpose, never to dodge a rule.

## Invariants

- **Serve with `serveStdio(factory)`**, not `server.connect(new StdioServerTransport())`: the
  latter stays on the 2025 wire. Keep `legacy: "serve"` until the clients we target (Claude
  Desktop, Claude Code, Cowork) are confirmed to open 2026-07-28 connections.
- **No sessions.** The factory may run more than once per process (a `server/discover` probe gets
  its own instance). State between calls travels as server-issued handles in tool arguments.
- **stdout is the JSON-RPC stream.** Log via `src/logging.ts`. Enforced by oxlint `no-console`, the
  architecture test, and the e2e test that parses every stdout line.
- **Return, don't throw.** Handlers return `toolError(code, message)` with a code from
  `src/domain/error-codes.ts`; the seam's catch is a safety net that logs a bug.
- **Text carries everything.** Some clients drop `structuredContent`, so the text content repeats
  every fact the model must act on.
- **`tools/list` order is the registry order** (`src/tools/registry.ts`), identical on every connection.
- Lint limits (complexity, max-lines, max-params, max-depth) are errors. Split the code; don't
  raise the limit.

## Commands

`pnpm install` · `pnpm check` (format, lint, typecheck, knip, tests) · `pnpm build` ·
`pnpm test:coverage` (ratchet in `vitest.config.ts`: raise it, never lower it) · `pnpm dev`.

## Process

Work on a branch, open a PR, merge to `main` only when CI is green. Code, commits, issues and
PRs are in English.
