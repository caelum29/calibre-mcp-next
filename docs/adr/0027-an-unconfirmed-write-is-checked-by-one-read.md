---
status: accepted
date: 2026-11-28
---

# A use-case checks an Unconfirmed write with one read before it reports it

Amends [ADR-0025](0025-content-server-writes-own-port-sent-once.md). Decided with Artem on
2026-11-28, in the review of the Write tickets before Write 0. ADR-0025 sends a write once and
turns a write with no answer or a 5xx into an **Unconfirmed write**, whose text tells the model to
check the Book. The Write tickets ([#32](https://github.com/caelum29/calibre-mcp-next/issues/32),
[#34](https://github.com/caelum29/calibre-mcp-next/issues/34),
[#35](https://github.com/caelum29/calibre-mcp-next/issues/35)) expected the server to settle that
itself, as the Old server did for its issues #342 and #413. This ADR settles it for the server.

## One read after `write_unconfirmed`

- The write port still returns `write_unconfirmed` (ADR-0025 is unchanged there). The use-case that
  sent the write then makes **one read** of what it wrote, through the read port, and compares it with
  what the write asked for. The comparison is a domain function; the read uses the read port's normal
  deadline and retries.
- **`set-fields`:** every Field the call set now holds the value the call asked for → a **Committed
  write**, reported as success with "confirmed by re-read". Any Field differs → it stays an
  Unconfirmed write. A Field that already held that value before the write also confirms: either way
  the Library holds what was asked.
- **`delete-books`:** the Book is no longer in the Library → a Committed write. It is still there → it
  stays an Unconfirmed write.
- **`add-book`:** whether one read can tell the added Book apart from an earlier copy is decided in
  [#33](https://github.com/caelum29/calibre-mcp-next/issues/33). Until then an unconfirmed `add-book`
  stays an Unconfirmed write.
- The read-back failing (Calibre unreachable, a timeout) leaves the result an Unconfirmed write, with
  the text ADR-0025 gives it. A write that stays unconfirmed in a bulk call is reported per Book;
  #35 decides whether the loop goes on.

The read is not a retry: the write request is still sent once, and nothing is written again.

## Considered options

- **The model checks, as ADR-0025 says.** Rejected by Artem: it costs the model a turn after every
  dropped connection, and the Old server's regression tests for #342 and #413, which the Write tickets
  port, expect the server to settle it.
- **Retry the write.** Still rejected, for ADR-0025's reasons.
