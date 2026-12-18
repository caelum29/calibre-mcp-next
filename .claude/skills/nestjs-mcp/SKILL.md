---
name: nestjs-mcp
description: How @nestjs/mcp behaves at the version this repo pins - @Tool options, Zod input and output schemas, McpContext, what a returned value becomes, wiring a tool into a Slice module, testing it through the MCP client, and the module's known limits. Use when adding or changing an MCP tool or its test, touching McpModule config, or when a tool result or tools/list entry looks wrong.
compatibility: Verified against @nestjs/mcp 1.0.0 and @modelcontextprotocol/server 2.5.0 (2026-12-18).
---

# @nestjs/mcp in calibre-mcp-next

`@nestjs/mcp` is newer than any training data. Every claim below was checked against the installed package; the source file is named next to each one under `node_modules/@nestjs/mcp/dist/`. When `package.json` pins another version, re-read those files before relying on a claim, and update this skill in the same PR as the bump.

Repo rules this skill builds on, owned elsewhere: AGENTS.md "Invariants", ADR-0008 (descriptions, annotations, alwaysLoad), ADR-0010 (text carries everything), ADR-0019 (modules per Slice), ADR-0021 (a use-case is bound over its ports in its Slice module). Docs: https://docs.nestjs.com/mcp/primitives.md, https://docs.nestjs.com/mcp/testing.md.

## Adding a tool

1. **Use-case first**, in `src/app/<name>.ts`, over ports only, test-first with the `tdd` skill: the function `fn(ports, request)`, its `XPorts`, and beside them the bound type, the `create<Name>` factory and the DI token (see "A tool's use-case and its ports"). Done when the use-case tests are green with fakes from `test/fakes/`.
2. **Tool class** in `src/tools/<name>.tool.ts`, modelled on `src/tools/find-books.tool.ts`: `@Injectable()`, `@Inject(TOKEN)` on every constructor parameter, the use-case injected into a field named `run`, one `@Tool` method that calls `this.run(input)` and returns `toolOk(text, data)` or `toolError(code, message)`.
3. **Register it**: bind the use-case with `provideOverPorts` in the Slice module (`ReadModule`, `CurationModule` or `WriteModule`). A Read tool goes into `toolProviders` in `src/tools/pipeline/registry.ts` (its array order is the `tools/list` order; `ReadModule.forRoot(settings)` lists those of the Toolsets that are on). Every tool class declares its Toolset as `static readonly toolset: Toolset` beside its `@Tool` (#178). A Curation tool goes into `curationToolProviders` in the same file, which only `CurationModule` lists, after the Read tools, with or without the Write gate, since it only proposes (ADR-0041). A Write tool goes into `writeToolProviders` in the same file, which only `WriteModule` spreads, so it is listed after the Read and Curation tools and only with the Write gate on. A new port token is provided and exported by `CalibreCoreModule.forRoot(runtime)`; a write port only when `settings.writeEnabled`.
4. **Tool test** through the MCP client (see Testing). Done when it asserts `isError`, every fact of `structuredContent` in the text, and the annotations in `tools/list`.
5. `pnpm check` exits 0.

## `@Tool` options

Source: `interfaces/primitive-options.interface.d.ts`, `services/mcp-server.factory.js`; name checks in `utils/names.util.js` and `services/mcp-registry.service.js`.

| Option | Here |
|---|---|
| `name` | Required by convention (`calibre_<verb>_<noun>`); the default would be the method name. 1-128 chars of `A-Z a-z 0-9 _ - .`, starting and ending with a letter, digit or `_`; an invalid or duplicate name fails at startup. |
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
- `z.preprocess` works and advertises the inner schema. Some clients send numbers and arrays as strings: wrap those parameters with the coercion helpers in `src/tools/kit/coerce.ts` where that file exists. Parse booleans explicitly; `z.coerce.boolean()` reads `"false"` as `true`.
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

Return a `ToolResult` from `src/tools/kit/result.ts`. The module passes a returned result through as it is only when its `content` is non-empty or it has only a result's keys and, with an `outputSchema`, it has `structuredContent` or `isError: true`:

| Handler returns | Client gets |
|---|---|
| `toolOk(text, data)` | `text` as the text block, `data` as `structuredContent`, validated against `outputSchema` |
| `fencedToolOk(this.nonces, { text, data, fenceData, facts })` (`src/tools/kit/fenced-result.ts`) | What `toolOk` gives, with one fresh Untrusted fence: `text(fence)` writes the text block, `fenceData(data, wrap)` wraps every Book-text field of `structuredContent` |
| `toolError(code, message)` | `[code] message`, `isError: true` |
| `{ content }` with neither `structuredContent` nor `isError` | The whole object treated as data: `Output validation error: Invalid structured content ...`, `isError: true` |
| An empty `content: []` beside a key a `CallToolResult` does not have (`{ name, content: [] }`) | Treated as data, with or without an `outputSchema`; a result's keys are `content`, `structuredContent`, `isError`, `resultType`, `_meta` |
| Any other value | Its JSON as text and as `structuredContent`: the model gets raw JSON, so avoid it |

`ToolResult` from the kit always has a non-empty `content` and only result keys, so it is passed through; keep it that way rather than adding keys to a result (out-of-band facts ride in a `WeakMap`, `src/tools/kit/result.ts`).

A thrown error becomes an `isError` result: an `HttpException` or a `ProtocolError` keeps its message, anything else reads `Internal server error`. (A `ProtocolError` with code `UrlElicitationRequired` instead goes out as a JSON-RPC error, as the spec requires.) Here the global `InternalErrorFilter` catches a throw first and returns `[internal] <tool> failed unexpectedly ...`. Expected failures are `Result` values turned into `toolError` (ADR-0016); a throw is a bug. An exception filter may return an Observable; the module resolves it.

A resource (the Widget views in `src/tools/widget-views.tool.ts`) follows the same rule with its own keys (`contents`, `ttlMs`, `cacheScope`, `resultType`, `_meta`): a `{ contents }` that is not a valid `ReadResourceResult` is the resource's data. Bytes may be any `ArrayBuffer` or view; they become a base64 blob. The rest is in `toReadResourceResult` in the same file.

Text parity (ADR-0010): `formatX(report)` in `src/domain/` writes every fact the model acts on; the tool test checks each one is in the text.

## Modules

Source: `services/mcp-registry.service.js`; `src/calibre-core.module.ts`, `src/read.module.ts`, `src/app.module.ts`.

- `McpModule.forRoot` has no `include`, so tools are found on the providers of every module in the app. A tool is registered by being a provider; there is nothing else to call. (1.0.0 also has `McpRegistry.register()`, for primitives defined as data; not used here.)
- Tool providers are singletons. A request-scoped or transient provider, or one that depends on one, throws at startup.
- `CalibreCoreModule` provides ports and exports only their tokens. It is `@Global()` and registered once, by `AppModule.forRoot(runtime)` as `CalibreCoreModule.forRoot(runtime)`, so the Slice modules inject its tokens without importing it. `ReadModule.forRoot(settings)` lists the `toolProviders` of the Toolsets `CALIBRE_MCP_TOOLSETS` turns on, `CurationModule.forRoot(settings)` lists the `curationToolProviders` of those Toolsets, `WriteModule` lists `writeToolProviders`. `AppModule.forRoot` imports `WriteModule` only when `settings.writeEnabled` and the `write` Toolset is on, so its tools are absent from `tools/list` with the gate off and no write provider is built (ADR-0009). `main.ts` calls `AppModule.forRoot(loadRuntime(process.env, …))`: `runtime` is that `LoadedRuntime` (`src/load-runtime.ts`), and no other `src/` file reads the environment. `ReadModule`, `CurationModule` and `WriteModule` never import each other (ADR-0019).
- A Slice module provides its tools and their use-cases; a use-case is bound there, never in a tool file (next section).

### The `filter` option (not used here)

Source: `interfaces/mcp-module-options.interface.d.ts` (its JSDoc has the full contract), `services/mcp-server.factory.js` (`select`).

`filter(primitives, serving)` picks the primitives one server instance lists and serves. What the JSDoc does not make obvious for stdio:

- It runs once per connection, and once more when the connection opens with a `server/discover` probe whose instance is discarded: up to twice per connection, with a different `serving.era`.
- `serving` over stdio is only `{ era, transport: "stdio" }`: no client name, no capabilities, nothing from `initialize`.

The Write gate is module registration: `WriteModule` is imported only when writes are on, so its tools never reach the registry (ADR-0009). Toolsets (#178) are module registration too: the Slice modules that list tools by Toolset (`ReadModule.forRoot(settings)`, `CurationModule.forRoot(settings)`) register only the tool providers of the Toolsets that are on, so the list is fixed for the process and the same on every connection.

## A tool's use-case and its ports

Decided in ADR-0021 (#102). Every tool uses this pattern, also one whose use-case has a single port, and however many ports a use-case needs, the tool's constructor stays at one or two parameters, inside `max-params: 3`.

The use-case file, `src/app/find-books.ts`:

```ts
export interface FindBooksPorts { server: ContentServer }
export async function findBooks(ports: FindBooksPorts, request: FindBooksRequest): Promise<Result<…, FindBooksError>> { … }

/** findBooks bound to its ports: what the tool injects. */
export type FindBooks = (request: FindBooksRequest) => Promise<Result<…, FindBooksError>>;
export const createFindBooks = (ports: FindBooksPorts): FindBooks => (request) => findBooks(ports, request);
/** DI token for {@link FindBooks}. */
export const FIND_BOOKS = Symbol("FindBooks");
```

The Slice module, `src/read.module.ts`:

```ts
const useCases: Provider[] = [provideOverPorts(FIND_BOOKS, createFindBooks, { server: CONTENT_SERVER }), …];
// in ReadModule.forRoot(settings):
providers: [...useCases, ...readToolProviders(settings.toolsets)]
```

The tool:

```ts
constructor(@Inject(FIND_BOOKS) private readonly run: FindBooks) {}
// a tool that returns Book text also takes @Inject(NONCE_SOURCE) private readonly nonces: NonceSource
// and builds its success result with fencedToolOk(this.nonces, …), never untrustedFence itself
async findBooks(input: z.infer<typeof findBooksInput>): Promise<ToolResult> {
  const found = await this.run(input);
  …
}
```

- The field is `run`, not the use-case's name, because the `@Tool` method already has that name.
- `provideOverPorts` (`src/provide-over-ports.ts`) checks the port map against `XPorts` at compile time: a missing or extra port does not compile. It hides Nest's positional `inject` and `useFactory`.
- A use-case takes one request object (the era of `calibre_status` is a field of `StatusRequest`), or no argument when it has no input (`listLibraries`).
- Request and error types live in the use-case's file; `src/app/ports/` holds only ports. A use-case is never a port.
- A port built over other ports (`BOOK_TEXT_SOURCE`) is bound with the same helper in `CalibreCoreModule`.
- `test/architecture.test.ts` fails on `provide:` or `useFactory` in a `src/tools/` file, on a tool constructor that injects a token from `src/app/ports/` other than `NONCE_SOURCE`, and on `untrustedFence(` in `src/tools/` outside `src/tools/kit/fenced-result.ts`.
- Tests do not change: use-case tests call `findBooks(fakes, request)`, and tool tests override port tokens through `connectStdio`, which the factory then receives.

## Testing

**Tool seam:** `connectStdio(mode, extraProviders, ports)` in `test/helpers.ts`. It compiles the real `AppModule.forRoot(aLoadedRuntime({ settings, log }))` (the Write module joins only with `settings.writeEnabled`), replaces `RUNTIME_INFO`, `SETTINGS`, `CONTENT_SERVER` and `CONTENT_SERVER_WRITES` with `overrideProvider(...).useValue(...)` (a `FakeContentServer` unless given, the same one for both ports so a read sees a write), and connects an SDK `Client` to `McpStdioServer` over in-memory pipes. `mode` is `{ pin: "2026-07-28" }` or `"legacy"`; run both with `describe.each` when a tool reads `ctx.era`. Close every connection in `afterEach`. Model: `test/tools/status.tool.test.ts`.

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

- **Client capabilities have no shortcut on `McpContext`.** On a modern request they are in the envelope: `ctx.server.mcpReq.envelope?.["io.modelcontextprotocol/clientCapabilities"]` (typed `{}`). On a legacy connection the envelope is empty and the `initialize` capabilities sit on the SDK `Server`, which the module does not expose, so they are unknown. Read them with `clientCapabilitiesOf(ctx)` from `src/tools/kit/elicitation.ts`, which parses the envelope and answers `"unknown"` on a legacy connection (ADR-0034).
- **Elicitation without the SDK (ADR-0034).** Return the hand-built `InputRequiredResult` from `src/tools/kit/types.ts` (`elicitConfirmation` in `kit/elicitation.ts` builds a yes/no form); the module passes any value with `resultType: "input_required"` through. On the retried call, `ctx.server.mcpReq.requestState()` is the raw string the client echoed (no verify hook is set) and `ctx.server.mcpReq.inputResponses` the answers, both untrusted: `confirmationAnswer(ctx)` parses them. `test/tools/kit/elicitation.test.ts` keeps the literal equal to the SDK's `inputRequired()`. A test client answers a form after it declares `clientCapabilities: { elicitation: { form: {} } }` in `connectStdio` and calls `client.setRequestHandler("elicitation/create", …)`; on 2026-07-28 it fulfils the request and repeats the call itself.
- **No sessions:** `sessionId` is always `undefined` (AGENTS.md "No sessions").
- `ctx.server.mcpReq.log` is deprecated in 2026-07-28; log with Nest's `Logger`, which `src/adapters/log/jsonl-log.ts` writes to stderr.
- **MCP Apps Widgets need no SDK helper (#24).** A tool's `_meta.ui` (`{ resourceUri: "ui://…" }`, or `{ visibility: ["app"] }` for an app-only tool) is plain `@Tool({ _meta })`, built from `src/tools/kit/widgets.ts`; the view is a `@Resource` with `mimeType: "text/html;profile=mcp-app"` returning the HTML string. The SDK lists app-only tools like any other: the host hides them from the model, and the catalog lint measures size over `modelFacingTools`. Only the server's `io.modelcontextprotocol/ui` capability needs code, the extension in `src/tools/extensions/mcp-apps.ts`. An app-only tool returns images after its text with `toolOkWithImages`.
- **MCP extensions go through our patch** ([ADR-0038](../../../docs/adr/0038-nestjs-mcp-is-patched-with-an-extensions-option-until-upstream-ships-one.md), [ADR-0052](../../../docs/adr/0052-mcp-extensions-take-the-sdks-server-extension-shape.md)). 1.0.0 itself has no extensions or capabilities option and builds each `McpServer` privately; a `pnpm patch` adds `McpModuleOptions.extensions?: readonly ServerExtension[]` (the SDK's type) and hands it to the constructor. So a synchronous `setup(ctx)` runs before the module registers tools, resources and prompts (an async one, and every setup after it, finishes before `connect`), once per server (so twice on a connection that opens with a `server/discover` probe, as `filter` is). An extension advertises itself with `ctx.capability(settings)` and adds its methods with `ctx.setRequestHandler`; `ctx` has no `serving`. An SDK feature that only attaches to an `McpServer` is attached through `ctx.mcp` under an id of our own, as `src/tools/extensions/skills.ts` does with the skill catalog of `skills/calibre/` (#738). A `setup` that throws fails the connection and is logged as `MCP stdio error: <message>`, without the extension's `id`. An extension lives in `src/tools/extensions/`, the one folder that may import `@modelcontextprotocol/server`. Leave the module's other private fields alone. The patch is `patches/@nestjs__mcp@1.0.0.patch` (one line in `dist/services/mcp-server.factory.js`, the option's type in `dist/interfaces/mcp-module-options.interface.d.ts`), registered in `pnpm-workspace.yaml` under `patchedDependencies` by the exact version. `AppModule` passes the list through `McpModule.forRootAsync` and the `MCP_EXTENSIONS` token (`src/tools/extensions/registry.ts`); tests pass their own with `connectStdio(mode, [], { extensions })`, model: `test/tools/extensions/mcp-extensions.test.ts`.

### On a bump of `@nestjs/mcp`

`pnpm install` fails with `ERR_PNPM_UNUSED_PATCH` until you do one of these. If the new version ships its own `extensions` option (https://github.com/nestjs/mcp/issues/47), delete the patch file and its `patchedDependencies` entry; the extensions already have the SDK's shape. Otherwise re-create the patch for the new version `<v>`:

1. Copy the old patch out (`cp patches/@nestjs__mcp@1.0.0.patch /tmp/old.patch`), delete it and its `patchedDependencies` entry, set the new version in `package.json`, then `pnpm install`.
2. `pnpm patch @nestjs/mcp@<v> --edit-dir /tmp/nestjs-mcp`, then `patch -p1 -d /tmp/nestjs-mcp < /tmp/old.patch`; fix by hand any hunk that does not apply, keeping the same few lines.
3. `pnpm patch-commit /tmp/nestjs-mcp`. Check that the key in `pnpm-workspace.yaml` is `@nestjs/mcp@<v>` (an exact version, never the bare name) and put back the comments `patch-commit` drops from that file.
4. Re-read the files this skill names, update this section and the `compatibility` line, and run `pnpm check`: `test/tools/extensions/mcp-extensions.test.ts` proves the option still works on both eras.
