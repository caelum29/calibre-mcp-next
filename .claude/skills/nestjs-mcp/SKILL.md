---
name: nestjs-mcp
description: How @nestjs/mcp behaves at the version this repo pins - @Tool options, Zod input and output schemas, McpContext, what a returned value becomes, wiring a tool into a Slice module, testing it through the MCP client, and the module's known limits. Use when adding or changing an MCP tool or its test, touching McpModule config, or when a tool result or tools/list entry looks wrong.
compatibility: Verified against @nestjs/mcp 0.0.4 and @modelcontextprotocol/server 2.4.0 (2026-11-26).
---

# @nestjs/mcp in calibre-mcp-next

`@nestjs/mcp` is 0.0.x and newer than any training data. Every claim below was checked against the installed package; the source file is named next to each one under `node_modules/@nestjs/mcp/dist/`. When `package.json` pins another version, re-read those files before relying on a claim, and update this skill in the same PR as the bump.

Repo rules this skill builds on, owned elsewhere: AGENTS.md "Invariants", ADR-0008 (descriptions, annotations, alwaysLoad), ADR-0010 (text carries everything), ADR-0019 (modules per Slice). Docs: https://docs.nestjs.com/mcp/primitives.md, https://docs.nestjs.com/mcp/testing.md.

## Adding a tool

1. **Use-case first**, in `src/app/`, over ports only, test-first with the `tdd` skill. Done when the use-case tests are green with fakes from `test/fakes/`.
2. **Tool class** in `src/tools/<name>.tool.ts`, modelled on `src/tools/status.tool.ts`: `@Injectable()`, `@Inject(TOKEN)` on every constructor parameter, one `@Tool` method that calls the use-case and returns `toolOk(text, data)` or `toolError(code, message)`.
3. **Register it**: a Read tool goes into `toolProviders` in `src/tools/registry.ts` (its array order is the `tools/list` order; `ReadModule` spreads it). A Write tool goes into `WriteModule`. A new port token is provided and exported by `CalibreCoreModule`.
4. **Tool test** through the MCP client (see Testing). Done when it asserts `isError`, every fact of `structuredContent` in the text, and the annotations in `tools/list`.
5. `pnpm check` exits 0.

## `@Tool` options

Source: `interfaces/primitive-options.interface.d.ts`, `services/mcp-server.factory.js`.

| Option | Here |
|---|---|
| `name` | Required by convention (`calibre_<verb>_<noun>`); the default would be the method name. 1-128 chars of `A-Z a-z 0-9 _ - .`; a duplicate name fails at startup. |
| `title` | Always set (ADR-0008). |
| `description` | First sentence in the user's words, ~1,000 chars (ADR-0008). |
| `inputSchema` | Omit for a no-argument tool. |
| `outputSchema` | Always set: it is advertised and validates `structuredContent` on the way out. |
| `annotations` | All four hints explicit: `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` (ADR-0008). |
| `_meta` | Advertised in `tools/list` exactly as given. Always-loaded tools carry `{ "anthropic/alwaysLoad": true }`; ADR-0008 lists which. |
| `scopes` | Not used: never checked over stdio. |

```ts
@Tool({
  name: "calibre_list_libraries",
  title: "List Calibre libraries",
  description: "List my Calibre libraries and how many books each one has. ...",
  outputSchema: listLibrariesOutput,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  _meta: { "anthropic/alwaysLoad": true },
})
async listLibraries(): Promise<ToolResult> { ... }
```

## Schemas

Source: `utils/schema.util.js`. Zod 4 (`import { z } from "zod"`); the schema is converted to JSON Schema draft 2020-12 once at startup.

- The input root is an object: `z.object({ ... })`. Anything else throws a `TypeError` at startup.
- Every parameter gets `.describe()`: it is the only place a parameter is documented (ADR-0008, ADR-0013).
- `z.preprocess` works and advertises the inner schema. Some clients send numbers and arrays as strings: wrap those parameters with the coercion helpers in `src/tools/coerce.ts` where that file exists. Parse booleans explicitly; `z.coerce.boolean()` reads `"false"` as `true`.
- The SDK validates arguments before the handler runs. A failure is an `isError` result with the SDK's own text, `Input validation error: Invalid arguments for tool <name>: <path>: <reason>`, with no `[code]` prefix; guards, filters and `InternalErrorFilter` never see it.

## The handler and `McpContext`

Source: `services/mcp-server.factory.js`, `interfaces/mcp-context.interface.d.ts`.

The method is called as `(input, ctx)`. A tool without `inputSchema` still gets `{}` as `input`, so the context is always the second parameter: `status(_input: unknown, ctx: McpContext)`.

What this repo uses from `ctx`:

- `ctx.era`: `"modern"` (2026-07-28) or `"legacy"` (2025 `initialize`). Both are served over stdio (`stdio: { legacy: "serve" }`).
- `ctx.signal`: aborted when the client cancels; pass it to Content Server I/O.
- `ctx.reportProgress(progress, total?, message?)`: a no-op unless the request carries a `progressToken`; `progress` must grow.
- `ctx.server`: the SDK request context, for what has no shortcut (see Limits).

`ctx.transport` is `"stdio"` in production; `ctx.request`, `authInfo` and `sessionId` are `undefined` here.

## Results

Source: `utils/results.util.js`, `utils/errors.util.js`.

Return a `ToolResult` from `src/tools/result.ts`. With an `outputSchema`, the module passes a returned result through as it is only when it has `structuredContent` or `isError: true`:

| Handler returns | Client gets |
|---|---|
| `toolOk(text, data)` | `text` as the text block, `data` as `structuredContent`, validated against `outputSchema` |
| `toolError(code, message)` | `[code] message`, `isError: true` |
| `{ content }` with neither `structuredContent` nor `isError` | The whole object treated as data: `Output validation error: Invalid structured content ...`, `isError: true` |
| Any other value | Its JSON as text and as `structuredContent`: the model gets raw JSON, so avoid it |

A thrown error becomes an `isError` result: an `HttpException` keeps its message, anything else reads `Internal server error`. Here the global `InternalErrorFilter` catches it first and returns `[internal] <tool> failed unexpectedly ...`. Expected failures are `Result` values turned into `toolError` (ADR-0016); a throw is a bug.

Text parity (ADR-0010): `formatX(report)` in `src/domain/` writes every fact the model acts on; the tool test checks each one is in the text.

## Modules

Source: `services/mcp-registry.service.js`; `src/calibre-core.module.ts`, `src/read.module.ts`, `src/app.module.ts`.

- `McpModule.forRoot` has no `include`, so tools are found on the providers of every module in the app. A tool is registered by being a provider; there is nothing else to call.
- Tool providers are singletons. A request-scoped or transient provider, or one that depends on one, throws at startup.
- `CalibreCoreModule` provides ports and exports only their tokens. `ReadModule` imports it and lists `toolProviders`. `WriteModule` (it arrives with the Write slice) is imported by `AppModule` only when writes are enabled, so its tools are absent from `tools/list` with the gate off (ADR-0009). `ReadModule` and `WriteModule` never import each other (ADR-0019).
- Use-cases are plain functions over ports (`getStatus({ server, settings, runtime }, era)`); the tool injects the ports and passes them in.

## Testing

**Tool seam:** `connectStdio(mode, extraProviders, ports)` in `test/helpers.ts`. It compiles the real `AppModule`, replaces `RUNTIME_INFO`, `SETTINGS` and `CONTENT_SERVER` with `overrideProvider(...).useValue(...)` (a `FakeContentServer` unless given), and connects an SDK `Client` to `McpStdioServer` over in-memory pipes. `mode` is `{ pin: "2026-07-28" }` or `"legacy"`; run both with `describe.each` when a tool reads `ctx.era`. Close every connection in `afterEach`. Model: `test/tools/status.tool.test.ts`.

```ts
const connected = await connectStdio({ pin: "2026-07-28" }, [], { server: new FakeContentServer({ ... }) });
const result = await connected.client.callTool({ name: "calibre_status", arguments: {} });
expect(result.isError).toBeFalsy();
expect(result.structuredContent).toMatchObject({ writeGate: "off" });
```

- A new port the test must replace joins `PortOverrides` and the `overrideProvider` chain in `test/helpers.ts`, so tests never reach a real adapter.
- `extraProviders` adds throwaway tools to the real app, as the safety-net test in `test/app-module.test.ts` does with `BoomTool`.
- `connectMcpClient(moduleRef)` from `@nestjs/mcp/testing` (`testing/index.js`) also works on a compiled module with `path: false`, but goes through the HTTP handler, so `ctx.transport` is `"http"`. Prefer `connectStdio`: it is the transport we ship. `moduleRef.createNestApplication()` needs `@nestjs/platform-express`, which is not installed.
- Calling the tool method directly skips argument validation, the filter and result conversion; test logic at the use-case seam instead (ADR-0014).
- `test/e2e/stdio.test.ts` spawns `src/main.ts` and checks both eras and that stdout carries only JSON-RPC.

## Limits

- **Client capabilities have no shortcut on `McpContext`.** On a modern request they are in the envelope: `ctx.server.mcpReq.envelope?.["io.modelcontextprotocol/clientCapabilities"]` (typed `{}`; cast it). On a legacy connection the envelope is empty and the `initialize` capabilities sit on the SDK `Server`, which the module does not expose, so they are unknown. Code that branches on `elicitation` (ADR-0003) handles "unknown".
- **Elicitation** is `inputRequired()` and `acceptedContent()` from `@modelcontextprotocol/server`, with answers in `ctx.server.mcpReq.inputResponses` (untrusted, unvalidated). `src/` may not import the SDK (architecture test), so the first ticket that needs it decides the seam.
- **No hook for MCP extensions** (Tasks, Skills over MCP, MCP Apps): `McpModuleOptions` has no extensions or capabilities field, and the factory builds each `McpServer` privately. Upstream request: https://github.com/nestjs/mcp/issues/47. Leave the module's private fields alone; a feature that needs an extension waits for that issue or gets its own ADR.
- **No sessions:** `sessionId` is always `undefined` (AGENTS.md "No sessions").
- `ctx.server.mcpReq.log` is deprecated in 2026-07-28; log with Nest's `Logger`, which `src/adapters/jsonl-log.ts` writes to stderr.
