# src/adapters/ — port implementations

Each adapter implements a port from `src/app/ports/`, one group per kind (content-server,
converters, storage, log, matching, runtime, local-files, index-store, models). A file here may import domain, app, `node:` and the
packages its port wraps; never tools or Nest. `src/calibre-core.module.ts` binds them to port
tokens. `log/jsonl-log.ts` is the Server log and also Nest's logger.

- **Every Calibre call goes over Content Server HTTP**, writes included; never spawn `calibredb`
  ([ADR-0002](../../docs/adr/0002-writes-over-content-server-http.md)). The only local processes
  are the text converters ([ADR-0004](../../docs/adr/0004-extract-book-text-locally.md)), the programs
  that draw and convert the images of a PDF (poppler, macOS's `sips`;
  [ADR-0058](../../docs/adr/0058-figures-are-a-slice-of-their-own-in-two-parts.md)) and the platform's link opener that `runtime/calibre-viewer.ts` hands a calibre:// link to (#24).
- **A write is sent once** through the transport's `write`: one attempt with the route's timeout,
  never retried, and the tool call's cancel signal never reaches it, because the request may
  already be a Committed write. No answer, or a 5xx, is `write_unconfirmed`; reads keep their
  retries ([ADR-0025](../../docs/adr/0025-content-server-writes-own-port-sent-once.md)).
- **Persistent state goes through ports:** `DataDir` (platform data dir named `calibre-mcp-next`
  until 1.0, override `CALIBRE_MCP_DATA_DIR`), `TextCache` (key: Library ID, book id, Format,
  Format stamp, ADR-0071; size LRU of 2 GB, `CALIBRE_MCP_TEXT_CACHE_MB`, where what only a batch read stored goes first, ADR-0060; an in-memory fake with the same contract) and, from the
  Write Slice on, `Signer` (`runtime/hmac-signer.ts`: HMAC-SHA256, key from `CALIBRE_MCP_SECRET`, else
  `signer.key` generated into the data directory with mode `0600` on first use and shared by every
  process on it; bound in `CalibreCoreModule`, used by the Write Slice's Confirmation).
  Widget handles are stateless and signed
  ([ADR-0019](../../docs/adr/0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- **Only `models/lazy-model.ts` names `@huggingface/transformers`, inside an `import()`**: a server that needs no model
  must start without it. CI has no model, so a change there is also checked on the Mac with
  `CALIBRE_MCP_MODELS_DIR=<folder> pnpm test test/adapters/models` and `pnpm eval --gate`.
