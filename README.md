# calibre-mcp-next

A from-scratch rewrite of [calibre-mcp](https://github.com/caelum29/calibre-mcp): an MCP server for
a [Calibre](https://calibre-ebook.com/) ebook library, built for MCP protocol revision 2026-07-28 on
the TypeScript SDK v2, with [NestJS MCP](https://docs.nestjs.com/mcp/overview).

**Status:** early. The Read Slice is in progress ([ADR-0001](docs/adr/0001-port-by-vertical-slices.md)):
the server finds, describes and reads the Books of a Library. Write and Semantic search come next.

## Tools

In `tools/list` order (`test/readme-tools.test.ts` keeps this list equal to `src/tools/pipeline/registry.ts`):

- `calibre_status`: whether the Content Server is reachable, which Libraries it serves, and Recent errors.
- `calibre_list_libraries`: the Libraries, with their Library ID and how many Books each has.
- `calibre_find_books`: Books by title, author, tag, series or any Calibre search expression.
- `calibre_get_book`: every Field and Format of one Book, with a link to it in Calibre's web UI.
- `calibre_search_full_text`: Books whose text matches, through Calibre's full-text search.
- `calibre_read_book`: the text of one Book, a window at a time.
- `calibre_search_in_book`: where a phrase, words or a regex occur inside one Book.
- `calibre_get_book_outline`: the chapter map of one Book, with where each part starts.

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

Settings are environment variables: `CALIBRE_MCP_SERVER_URL` (default `http://localhost:8080`),
`CALIBRE_MCP_USERNAME` and `CALIBRE_MCP_PASSWORD` (set both for a Content Server that asks for a
login, [ADR-0007](docs/adr/0007-optional-login-for-remote-content-servers.md)), and
`CALIBRE_MCP_ENABLE_WRITE` (write tools are listed only when on).

Until it ships as `calibre-mcp` 1.0 (`docs/adr/0006-next-becomes-calibre-mcp-1-0.md`), it runs
beside the old server under its own name, `calibre-mcp-next`, with its own data directory, so both
can be connected at once and compared.

The server answers both 2026-07-28 clients and clients that still open with the 2025 `initialize`
handshake; `calibre_status` reports which one this connection uses.

## Develop

See [AGENTS.md](AGENTS.md) for the layers and invariants. `pnpm check` runs everything CI runs.

## License

MIT
