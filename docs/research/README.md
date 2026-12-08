# Research notes

Findings gathered before a decision: sources, probes, route lists. A note is a finding aid; the
decision is the ADR that cites it ([docs/adr/](../adr/README.md)), and where the two disagree the
ADR wins. A note stays after its ADR is accepted when a later ticket still needs its detail, and
its first line names that ADR.

| Note                                           | Used by                                                                                                                        |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [write-path.md](write-path.md)                 | [ADR-0002](../adr/0002-writes-over-content-server-http.md); the route table for the Write slice live probe (#31)               |
| [claude-p-tool-eval.md](claude-p-tool-eval.md) | No ADR: recommends keeping `pnpm tool:eval` on the Claude API, not `claude -p` (spike on branch `research/claude-p-tool-eval`) |
