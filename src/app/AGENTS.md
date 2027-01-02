# src/app/ — use-cases over domain and ports

A file here imports domain and app files only: no adapters, no Nest, no MCP, no packages.

- **Ports** live in `ports/<adapter group>.ts`, each with its DI token. A use-case reaches anything
  outside the process only through a port.
- **A use-case** is a function over its ports and a request that returns a `Result`
  (`getBook(ports, request)`), plus the bound type the tool injects (`GetBook`), its token
  (`GET_BOOK`) and a factory over the ports only (`createGetBook`), which the Slice module binds
  with `provideOverPorts` ([ADR-0021](../../docs/adr/0021-use-cases-are-bound-over-their-ports-in-the-slice-module.md)).
- **Use-cases never call use-cases.** Shared logic is a domain service or a port (`BookTextSource`,
  `LibraryResolver`), so a use-case's factory lists only ports
  ([ADR-0019](../../docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
  The architecture test checks it.
- **A use-case with several writes in a loop** takes the call's signal and starts no write after a
  cancel; a write already sent, and what settles it, still runs.
