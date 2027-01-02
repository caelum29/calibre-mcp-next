---
status: accepted
date: 2026-12-01
---

# `@nestjs/mcp` is patched with an `extensions` option until upstream ships one

Amended by [ADR-0052](0052-mcp-extensions-take-the-sdks-server-extension-shape.md): the option takes
the SDK's `ServerExtension`, `setup` runs before registration, and the log record of a throwing
`setup` no longer names the extension.

Note of 2027-01-02: the exit below has happened. `@nestjs/mcp` 1.1.0 ships the `extensions` option, so
the patch is gone ([#1039](https://github.com/caelum29/calibre-mcp-next/issues/1039)): a `pnpm patch`
did not travel with the packed package, and an npm install served no extensions.

Decided with Artem on 2026-12-01, in a grilling after comparing `@nestjs/mcp` 0.0.5 with
`@rekog/mcp-nest` 2.1.0.

Three issues need code that holds the SDK `McpServer` before it connects: Tasks
([#10](https://github.com/caelum29/calibre-mcp-next/issues/10)), Skills over MCP
([#11](https://github.com/caelum29/calibre-mcp-next/issues/11)) and any other MCP extension. `@nestjs/mcp`
0.0.5 builds each server privately (`dist/services/mcp-server.factory.js`, the one `new McpServer(`)
and has no option to reach it. Its maintainer agreed on
[nestjs/mcp#47](https://github.com/nestjs/mcp/issues/47) (2026-11-26) to pass the SDK's `extensions`
option (`{ id, setup(ctx) }`) through `McpModule`, but only once an SDK release has it;
`@modelcontextprotocol/server` 2.4.0 has none. We do not wait for it.

What was checked in `@modelcontextprotocol/server` 2.4.0 on 2026-12-01:

- Code holding the `McpServer` can register a method outside the core set with the three-argument
  `server.server.setRequestHandler(method, { params, result }, handler)`. On a 2026-07-28 connection
  `tasks/get` and `tasks/cancel` pass this way; `tasks/list` and `tasks/result` cannot be served.
- `server.server.registerCapabilities({ extensions: { [id]: {} } })` advertises an extension, before
  `connect` only. The Skills extension's `attach(server)` does this itself, and one loaded catalog
  serves any number of servers.
- `requestState`, `inputRequired` and `cacheHints` are read only by the `McpServer` constructor.
- Wrapping the `tools/call` handler needs the private `_requestHandlers` map; re-registering the
  handler through `setRequestHandler` runs the SDK's validation twice. There is no middleware API.

## Decision

- **A `pnpm patch` of `@nestjs/mcp`, not a fork and not another library.** It adds one option,
  `McpModuleOptions.extensions: Array<{ id: string; setup(ctx): void }>`, named and shaped as
  upstream promised on nestjs/mcp#47, so the call sites stay when upstream ships its own. Until then
  `ctx` is ours: `{ server, serving }`, the SDK `McpServer` and the `serving` value the `filter`
  option receives (era, transport).
- **`setup` runs in `McpServerFactory.create()`**, after the module registers the tools, resources
  and prompts and before the server connects, once per server: per stdio connection, and once more
  for a `server/discover` probe that the SDK then discards.
- **A `setup` that throws fails that connection**, as a throwing `filter` does, and the Server log
  gets a record naming the extension's `id`. A client is never served silently without an extension.
- **The patch holds only that option.** No pass-through of `capabilities`, `requestState`,
  `inputRequired` or `cacheHints`, and no client capabilities on `McpContext` for 2025-era
  connections: every extra line is one more conflict on a bump, and none of them is needed now.
- **`src/tools/extensions/` is the one place in `src/` that may import `@modelcontextprotocol/server`.**
  Each extension lives there and nothing else knows the patch. The patch re-exports no SDK helper,
  because upstream will not either. Extensions get their ports and settings through
  `McpModule.forRootAsync({ inject, useFactory })`.
- **A bump fails loudly.** `patchedDependencies` names the exact version (`@nestjs/mcp@0.0.5`), so a
  new version leaves the patch unused and `pnpm install` fails (`allowUnusedPatches` is off); a patch
  that no longer applies fails it too. A stdio contract test checks that `setup` runs for every
  server and that each extension answers on the wire, on both eras.
- **Exit:** when `@nestjs/mcp` releases its `extensions` option, move each extension's `setup` body
  to the SDK's extension context and delete the patch. The `nestjs-mcp` skill's bump steps say so.

## Considered options

- **Wait for nestjs/mcp#47.** No date: it waits on an SDK release first.
- **Switch to `@rekog/mcp-nest` 2.1.0.** It already serves Skills and has a `serverMutator` hook,
  but tools become `@McpController` message handlers under a microservice strategy, its stdio
  transport takes no streams (the test harness needs them, and the wire tap did), and it has no Tasks either.
- **A fork.** A repository to keep, a build to publish and every upstream release to merge, for the
  same ten lines.
- **Re-export the SDK helpers from the patched `@nestjs/mcp`**, keeping `src/` free of SDK imports.
  Lines that upstream will never carry, kept in the patch for good.
- **A general `onServer(server)` hook.** Works the same today, but differs from upstream's name and
  shape, so every call site would change at the exit.

## Consequences

- AGENTS.md's invariant "No direct MCP SDK imports in src/" gets its one exception, enforced by
  `test/architecture.test.ts`.
- [#11](https://github.com/caelum29/calibre-mcp-next/issues/11) is unblocked;
  [#10](https://github.com/caelum29/calibre-mcp-next/issues/10) too, though nothing runs as a Task
  until the Semantic search Slice has its index build.
- [#64](https://github.com/caelum29/calibre-mcp-next/issues/64) replaced the stdio wire tap of
  [ADR-0020](0020-server-log-written-for-agents.md) once the SDK shipped `ctx.use("tools/call")`
  middleware ([ADR-0053](0053-sdk-rejections-are-logged-by-an-extension.md)). Until then the tap was
  kept rather than rebuilt on the SDK's private handler map.
- Clients on 2025-era connections keep the in-band Confirmation path of
  [ADR-0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md).
- Extension handlers run outside Nest's guards, interceptors and filters, as upstream's will.
