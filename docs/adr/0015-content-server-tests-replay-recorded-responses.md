---
status: accepted
date: 2026-11-25
---

# Content Server tests replay recorded responses from a Test library

Amended by [ADR-0025](0025-content-server-writes-own-port-sent-once.md): recordings of writes are keyed by
method, target and body, and the recorder serves a throwaway copy of the Test library for them.

CI has no Calibre, and the Content Server's response shapes are what broke the Old server most often,
so its adapter is tested against real responses recorded once, not against responses written by hand.

- **Test library.** A small Calibre library of public-domain books (Project Gutenberg), in PDF and
  EPUB, with the metadata the tests need. Recordings from it can be committed, and the repository
  becomes public at 1.0 ([ADR-0006](0006-next-becomes-calibre-mcp-1-0.md)), so no recording ever comes
  from Artem's own libraries.
- **Recording.** `pnpm record:fixtures` runs on a machine with Calibre, against a Content Server that
  serves the Test library, and saves each response raw (status, headers such as `Server: calibre X`,
  body) under `test/fixtures/content-server/`. It is re-run when Calibre changes; the diff of the
  recordings shows what changed. JSON bodies are stored parsed and pretty-printed, so replay sends
  equivalent JSON rather than Calibre's exact bytes (already not exact: bodies are stored decoded and
  local paths are scrubbed).
- **Replay.** Adapter contract tests start a local `node:http` server that answers from the recordings,
  so they exercise real URLs, headers, and the digest and basic login of
  [ADR-0007](0007-optional-login-for-remote-content-servers.md).
- **One contract suite, three targets.** The suite that states what the Content Server port promises
  runs against the in-memory `FakeContentServer` used by use-case tests and against the real adapter
  over the replay server, so the fake cannot drift from Calibre. A planned `pnpm test:live`
  ([#44](https://github.com/caelum29/calibre-mcp-next/issues/44), not added yet) will run the same
  suite against a running Content Server named by an environment variable; it is a local step before
  a PR that touches the adapter, never part of CI.

The first recording needs Artem's Mac (or a Remote Control session on it) when the HTTP adapter ticket
starts.

## Considered

- Hand-written JSON responses taken from the Old server's code and Calibre's documentation. Cheaper to
  start, but the responses would be guesses.
- Tests only against a live Calibre. Truest, but CI cannot run them, and they depend on the GUI running.
