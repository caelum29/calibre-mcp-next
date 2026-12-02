---
status: accepted
date: 2026-11-28
---

# Content Server writes have their own port over one transport, and are sent once

Amended by [ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md): after
`write_unconfirmed` the use-case makes one read of what it wrote, and reports a Committed write when
the Library already holds it.

Decided with Artem in the grilling of the 2026-11-28 architecture review, before
[#31](https://github.com/caelum29/calibre-mcp-next/issues/31). The Content Server adapter could only
send GET requests: `roundTrip` took no method or body, the digest login hashed `GET:` into every
request, and the read-only check of [ADR-0008](0008-narrow-tools-for-host-tool-search.md) had no
write port to check against. The Write Slice needs POST for every write
([ADR-0002](0002-writes-over-content-server-http.md)), and so do some read tools
([ADR-0024](0024-content-server-endpoints-map-to-task-tools.md)). Each fact about Calibre below was
read from the source at `v9.19.0` on 2026-11-28.

## Two ports over one transport

- **Writes go through their own port**, with its own DI token in `WRITE_PORTS`. Reads stay on the
  `ContentServer` port. A call is on the write port when it changes a Library, not when it is a
  POST: the `/cdb/cmd` reads of ADR-0024 (annotations, notes) are POSTs on the read port.
  `test/catalog/read-only.test.ts` swaps a whole port for a recorder, so one port with both kinds of
  method would make it catch every read or none.
- **One transport sends every request**: method, body, login state, the login scheme, deadline, and
  the retries of reads. It is private to `src/adapters/content-server/`, not a port, because it has
  one adapter and use-cases fake ports, not HTTP. One instance per process serves both ports, so they
  share one login.
- **The digest login hashes the request's own method.** Calibre computes the digest from
  `method:uri`, and its auth mode is the same for every route: `auto` means digest over plain HTTP,
  basic only when Calibre itself holds the TLS certificate.

## A write is sent once

A write request is never retried, and a cancelled tool call does not abort it: the request may
already have become a **Committed write**. Its outcome is one of three:

- **Calibre answered and applied it:** a Committed write.
- **Nothing was sent, or Calibre refused before applying it:** a failure with its code. Connection
  refused is `unreachable`. HTTP 403 is `write_access_denied`, carrying Calibre's reason (anonymous
  without a trusted address, a read-only user, a user with per-library restrictions); the `/cdb/cmd`
  reads of ADR-0024 return the same code. A 403 for too many failed logins is `login_refused`. HTTP 413
  (`max_request_body_size`, 500 MB by default) is `upload_too_large` with Calibre's limit.
- **The request was sent and no answer came, or the answer was 5xx:** an **Unconfirmed write**,
  `write_unconfirmed`, not retryable. Its text tells the model to check the Book before it calls
  again. A 5xx counts here because Calibre can fail after applying part of a write (`delete-books`
  answers 500 when moving a file to the trash fails).

A write has one attempt with a fixed timeout: 10 seconds for `set-fields` and `delete-books`, 30
seconds for `items`, where one call changes every Book that carries the item (decided with Artem on
2026-12-02, [#240](https://github.com/caelum29/calibre-mcp-next/issues/240)), and 120 seconds for
`add-book`, which is Calibre's own idle-connection timeout. No `CALIBRE_MCP_*` variable is
added until a remote Library needs one
([#158](https://github.com/caelum29/calibre-mcp-next/issues/158)).

## Tests record writes by method and body

This extends [ADR-0015](0015-content-server-tests-replay-recorded-responses.md):

- **A recording is keyed by method, target and a hash of the body.** A GET without a body keeps its
  current file name. A JSON request body is stored in the recording, where a diff shows it; a file
  body (`add-book`) is stored only as its hash. The replay server records the method and body hash
  of each request it receives, so a test can check what the adapter sent.
- **Replay is stateless.** A recorded write answers with its recording, and later GETs are
  unchanged. A test that reads after a write runs on `FakeContentServer`, whose write port keeps
  state. The contract suite runs the write cases against the fake and against the real adapter over
  the replay server. The fake's write port has one failure setter, `failNext(method, error)`.
- **The recorder starts its own Content Server for writes**, on a fresh copy of the Test library in
  a temporary directory (`<tmp>/<random>/test-library`, so the Library ID stays `test-library`),
  with `--enable-local-write`. It records the write targets in a fixed order and deletes the copy.
  Each run starts from the same Library, and a write can never reach the Test library itself or a
  personal Library.

## Order of work

A new ticket, Write 0, comes before #31 and blocks it. It builds the transport, the digest fix, the
recording key, the recorder's own server, and the write routes with their error mapping, tested on
hand-made replay bodies listed on `PENDING_RECORDINGS`. #31 adds the write targets and records them
on the Mac. #32 declares the first write port method (`set-fields`), the stateful fake and the first
write contract cases.

## Considered options

- **Write methods on the `ContentServer` port, checked per method.** Rejected: the read-only check
  would have to know which method writes, and a new write method would be checked only if someone
  remembered to list it.
- **The transport as a port.** Rejected: one adapter, so a hypothetical seam, and use-case tests
  would fake HTTP instead of a port.
- **Retry the writes that are safe to repeat** (`set-fields` with Fields only, `delete-books`).
  Rejected by Artem: it saves the model one `calibre_get_book` call, but every route would need a
  "safe to repeat" flag, `set-fields` stops being safe once it adds Formats, and a retry seconds
  later can overwrite a value the human just saved in Calibre's edit dialog.
- **Recordings before and after each write, replayed in order.** Rejected: fixtures would depend on
  their order, and the fake already covers read-after-write.
- **All of this inside #31.** Rejected: #31 is a probe on the Mac; a large code change in it would
  hold up the probe.
