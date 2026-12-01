# PROTOTYPE, throwaway: MCP Apps widget without the extension capability (#24)

Question: does Claude Desktop render an MCP Apps widget served through `@nestjs/mcp` 0.0.5, which
cannot declare the `io.modelcontextprotocol/ui` extension capability (nestjs/mcp#47)?

`server.ts` is one Nest provider: tool `proto_show_widget` (definition and result carry
`_meta.ui.resourceUri` and the flat `ui/resourceUri`, as ext-apps' `registerAppTool` writes them)
and resource `ui://proto/hello.html` (`text/html;profile=mcp-app`): a yellow box that runs the
`ui/initialize` handshake and prints the host's notifications. `initialize` answers with
`capabilities: { tools, resources }` only.

Run outside any client (absolute paths, so it works from any cwd):

```bash
node node_modules/tsx/dist/cli.mjs --tsconfig prototypes/mcp-apps-widget/tsconfig.json prototypes/mcp-apps-widget/server.ts
```

Never merged to `main`; kept on branch `prototype/24-mcp-apps-widget` as the record behind #24.
