# Research notes

Findings gathered before a decision: sources, probes, route lists. A note is a finding aid; the
decision is the ADR that cites it ([docs/adr/](../adr/README.md)), and where the two disagree the
ADR wins. A note stays after its ADR is accepted when a later ticket still needs its detail, and
its first line names that ADR.

| Note                                                   | Used by                                                                                                                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [write-path.md](write-path.md)                         | [ADR-0002](../adr/0002-writes-over-content-server-http.md); the route table for the Write slice live probe (#31)                                                                                                                     |
| [claude-p-tool-eval.md](claude-p-tool-eval.md)         | No ADR: recommends keeping `pnpm tool:eval` on the Claude API, not `claude -p` (spike on branch `research/claude-p-tool-eval`)                                                                                                       |
| [tracing-for-tool-calls.md](tracing-for-tool-calls.md) | No ADR yet: facts for the grilling of #663 (traces for tool calls on top of the Server log)                                                                                                                                          |
| [reader-widget.md](reader-widget.md)                   | [ADR-0051](../adr/0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md): facts for the grilling of #707 (a Reader Widget like pdf-viewer) (pdf-viewer pattern, Calibre viewers, Claude MCP Apps limits) |
| [calibre-viewer-in-chat.md](calibre-viewer-in-chat.md) | [ADR-0051](../adr/0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md), for #707: the paths found to Calibre's own viewer (web reader framed, desktop viewer, plugins) in chat and driven by the agent |
