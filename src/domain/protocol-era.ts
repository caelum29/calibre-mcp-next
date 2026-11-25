// The MCP protocol era a connection was opened in. `modern` = revision 2026-07-28 (the
// per-request envelope, no sessions); `legacy` = the 2025 `initialize` handshake. serveStdio
// picks the era from the client's opening message and pins one server instance to it.
export type ProtocolEra = "modern" | "legacy";
