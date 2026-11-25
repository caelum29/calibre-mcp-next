# calibre-mcp-next

A from-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp): an MCP server for
a [Calibre](https://calibre-ebook.com/) ebook library, built for MCP protocol revision 2026-07-28 on
the TypeScript SDK v2, with [NestJS MCP](https://docs.nestjs.com/mcp/overview).

**Status:** skeleton. The server starts over stdio and answers one tool, `ping`. Library features
come next.

## Run

```sh
pnpm install
pnpm build
node dist/main.js   # speaks MCP on stdin/stdout
```

Claude Desktop / Claude Code config:

```json
{ "mcpServers": { "calibre-next": { "command": "node", "args": ["/path/to/calibre-mcp-next/dist/main.js"] } } }
```

Until it ships as `calibre-mcp` 1.0 (`docs/adr/0006-next-becomes-calibre-mcp-1-0.md`), it runs
beside the old server under its own name, `calibre-mcp-next`, with its own data directory, so both
can be connected at once and compared.

The server answers both 2026-07-28 clients and clients that still open with the 2025 `initialize`
handshake; `ping` reports which one this connection uses.

## Develop

See [AGENTS.md](AGENTS.md) for the layers and invariants. `pnpm check` runs everything CI runs.

## License

MIT
