---
status: accepted
date: 2026-11-25
---

# This rewrite ships as `calibre-mcp` 1.0, and lives beside the old server until then

Amended by [ADR-0067](0067-a-next-step-names-the-whole-command-and-the-models-have-a-folder.md): 1.0 moves
this server's files into the data directory `calibre-mcp`, and a table says which Old settings are dropped and which are still open.

The rewrite is not a new product: it ships as `calibre-mcp` 1.0, the same npm package and MCP Registry
entry (`io.github.caelum29/calibre-mcp`) as the old 0.x server, so existing users upgrade. Its code moves
into the public `caelum29/calibre-mcp` repository at 1.0, with the 0.x history kept in tags; this
repository stays private until then.

Note of 2026-12-28: this repository is already public (`gh repo view --json visibility`, first seen on
2026-12-25). The rest of the decision stands.

Until 1.0 it runs beside the old server: server name and data directory `calibre-mcp-next`, so the two
never share an Index or a text cache and both can be connected to Claude Desktop at once. Settings keep
the old `CALIBRE_MCP_` names where the meaning is the same (`SERVER_URL`, `LIBRARY`, `ENABLE_WRITE`,
`ADD_ROOTS`; new: `USERNAME`, `PASSWORD`, [ADR-0007](0007-optional-login-for-remote-content-servers.md)), so switching to 1.0 needs no config edits; `CALIBREDB_PATH` goes away with
[ADR-0002](0002-writes-over-content-server-http.md).

Note of 2027-01-02 ([#701](https://github.com/caelum29/calibre-mcp-next/issues/701)): `CALIBRE_MCP_LIBRARY` is read, as
the Default Library of a read. `CALIBRE_MCP_MAX_BOOK_BYTES` is dropped (a download is limited by a stall and a total
time, and a size limit is [#158](https://github.com/caelum29/calibre-mcp-next/issues/158)), and so is
`CALIBRE_MCP_BOARD_STYLE` (the Cover board has a switch between its views).

Release machinery (release-please, npm Trusted Publishing, the MCPB bundle, MCP Registry publishing,
`SECURITY.md`) is set up when the code moves to the public repository, not before. Pull request titles
are Conventional Commits from the start, so the history is ready for release-please.
