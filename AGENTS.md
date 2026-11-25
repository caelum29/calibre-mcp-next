# AGENTS.md — calibre-mcp-next

From-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp) (read-only reference:
port ideas, not code wholesale). Target: MCP protocol **2026-07-28** on the TypeScript SDK v2,
served through [NestJS MCP](https://docs.nestjs.com/mcp/overview) (`@nestjs/mcp`, built on
`@modelcontextprotocol/server`), Node ≥ 22, stdio transport.

## Layers

```
src/domain/       pure types + logic. Imports domain only; no node:, no packages.
src/app/          use-cases over domain + ports (src/app/ports.ts, with their DI tokens).
                  No adapters, no Nest, no MCP.
src/tools/        Nest providers whose @Tool methods call app/ use-cases; result builders and the
                  tool safety-net filter. May import zod, @nestjs/common, @nestjs/mcp. No adapters.
src/adapters/     implement ports (Calibre Content Server, calibredb, filesystem, process).
src/app.module.ts composition root: binds adapters to port tokens, lists tool providers,
                  configures McpModule.
src/main.ts       process entry: Nest application context + McpStdioServer.listen(). Nothing else.
src/logging.ts    stderr JSON-lines logger (Nest LoggerService).
```

`test/architecture.test.ts` enforces these directions; its failure messages name the fix. Add a
new top-level module to its `LAYER_OF` table on purpose, never to dodge a rule.

## Invariants

- **No direct MCP SDK imports in src/.** `@nestjs/mcp` is the seam: it builds the SDK server and
  runs `serveStdio` under `McpStdioServer`. Tools return the SDK-free `ToolResult` mirror
  (`src/tools/types.ts`), which the module passes through as a `CallToolResult`.
- **Keep `stdio: { legacy: "serve" }`** in `app.module.ts` until the clients we target (Claude
  Desktop, Claude Code, Cowork) are confirmed to open 2026-07-28 connections. `path: false`: no
  HTTP endpoint.
- **Explicit `@Inject(TOKEN)` on every constructor parameter.** The toolchain (tsx/esbuild, vitest,
  tsc) does not emit decorator metadata, so Nest cannot infer types; the architecture test checks it.
- **No sessions.** One server instance per connection, every tool on a singleton provider. State
  between calls travels as server-issued handles in tool arguments.
- **stdout is the JSON-RPC stream.** Log with Nest's `new Logger(context)`; main.ts installs the
  stderr logger from `src/logging.ts`. Enforced by oxlint `no-console`, the architecture test, and
  the e2e test that parses every stdout line.
- **Return, don't throw.** Handlers return `toolError(code, message)` with a code from
  `src/domain/error-codes.ts`. `InternalErrorFilter` is a safety net that turns a stray throw into
  an `[internal]` result and logs it as a bug.
- **Text carries everything.** Some clients drop `structuredContent`, so the text content repeats
  every fact the model must act on. Return a `ToolResult` (`toolOk(text, data)`), not a bare value:
  a bare value becomes raw JSON text.
- **`tools/list` order is `toolProviders` order** (`src/tools/registry.ts`), identical on every
  connection. A new tool class is listed there.
- Lint limits (complexity, max-lines, max-params, max-depth) are errors. Split the code; don't
  raise the limit.

## Commands

`pnpm install` · `pnpm check` (format, lint, typecheck, knip, tests) · `pnpm build` ·
`pnpm test:coverage` (ratchet in `vitest.config.ts`: raise it, never lower it) · `pnpm dev`.

## Process

Work on a branch, open a PR, merge to `main` only when CI is green. Code, commits, issues and
PRs are in English.
