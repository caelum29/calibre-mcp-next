# src/tools/ — MCP tools

Nest providers whose `@Tool` methods call app/ use-cases. A file here may import domain, app,
zod, rxjs, `@nestjs/common` and `@nestjs/mcp`; never adapters. The root holds only `*.tool.ts`;
what tools import lives in `kit/` (coercion, enum params, result builders, `ToolResult`), what the
modules import in `pipeline/` (registry, safety-net filter, call interceptor), and MCP extensions
in `extensions/`, the one folder of `src/` that may also import `@modelcontextprotocol/server`
([ADR-0052](../../docs/adr/0052-mcp-extensions-take-the-sdks-server-extension-shape.md)).
The Widget views are browser HTML/CSS/JS in `widgets/views/` (the board and the card ported from calibre-mcp): edit them there and run `pnpm widgets`, which inlines them into `widgets/generated.ts`, and the pinned `pdfjs-dist` the Reader draws with into `widgets/pdfjs.generated.json` (2 MB: never print it). `pnpm check` fails on drift, so run it after a `pdfjs-dist` bump too; lint and format skip the views. This layer binds no providers. Read the `nestjs-mcp` skill before changing a `@Tool`, its schemas or its test.

## A tool

- **Injects its use-case, never the use-case's ports:**
  `constructor(@Inject(GET_BOOK) private readonly run: GetBook)`, then `await this.run(input)`.
  `NONCE_SOURCE` is the one port a tool may inject
  ([ADR-0021](../../docs/adr/0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)).
- **Returns a `ToolResult`**, the SDK-free mirror in `kit/types.ts`, which the module passes
  through as a `CallToolResult`. Build it with `toolOk(text, data)`: a bare value becomes raw JSON
  text. A result that carries Book text is built with `fencedToolOk` (`kit/fenced-result.ts`), which
  fences the text and every Book-text field of `structuredContent` with one fresh nonce (#117).
- **Wire names are snake_case; the tool maps both ways**: parameters to the camelCase use-case input,
  the use-case result to `structuredContent`, field by field (`book_id`, `library_id`,
  [ADR-0008, _Wire names_](../../docs/adr/0008-narrow-tools-for-host-tool-search.md#wire-names)).
- **Text carries everything.** Some clients drop `structuredContent`, so the text repeats every
  fact the model must act on.
- **Hand the Server log its facts.** Pass `toolOk` and `toolError` a third argument with the
  Library ID the call resolved and the Book ids it acted on, on success and on failure
  (`failedLibraryId` reads a failure's). They ride beside the result, never on the wire; the
  `tool call` line takes them, and the error code, from there and never parses text (#120).
- **Return, don't throw.** A failed `Result` becomes `toolError(code, message)` with a code from
  `src/domain/kernel/error-codes.ts`. `pipeline/internal-error.filter.ts` is a safety net that
  turns a stray throw into an `[internal]` result and logs it as a bug.
- **Number, boolean, array and object parameters** use the helpers in `kit/coerce.ts`, never
  `z.coerce.boolean()`.
- **Definitions follow ADR-0008 to ADR-0013**: one job and one result shape per tool, a
  description on every parameter, all annotations explicit, and write tools unlisted when the Write
  gate is off. Read them before
  adding a tool.

## Adding a tool

1. List its class in `toolProviders` (`pipeline/registry.ts`), a Figures tool in `figuresToolProviders`, a Curation tool in
   `curationToolProviders`, which only the Curation module lists, or a Write tool in
   `writeToolProviders`, which only the Write module lists. `tools/list` order is that order,
   identical on every connection. A tool with a `cursor` parameter adds its name to `CURSOR_KINDS`;
   `test/catalog/tool-identity.test.ts` fails one that does not (#178). With the Write gate off, a
   result that names a write tool names `CALIBRE_MCP_ENABLE_WRITE` too
   (`test/catalog/write-gate.test.ts`, ADR-0064).
2. Add its calls as `test/catalog/scenarios/<tool>.ts` (named like its tool file without the suffix, a
   `Scenario[]`; a Write tool's with `writeEnabled` settings) and one import and one spread line, kept
   sorted by file name, to the index `test/catalog/scenarios.ts`. A shelf only this tool's scenarios use
   stays in its file; one that two or more tools use goes to `test/catalog/shelves.ts`.
   `test/catalog/` checks every listed tool: catalog lint, channel parity, read-only hints against
   `WRITE_PORTS`, string-form arguments, one fast-check property.
