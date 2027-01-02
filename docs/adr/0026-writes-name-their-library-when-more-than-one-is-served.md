---
status: accepted
date: 2026-11-28
---

# Writes name their Library when more than one is served

Decided with Artem in the grilling of card 3 of the 2026-11-28 architecture review (Library
resolution in one module), before [#32](https://github.com/caelum29/calibre-mcp-next/issues/32).
A Read call that names no Library reads the **Default Library**. A Write call that names no Library,
neither in its `library` argument nor through a Cursor or Handle, is refused while the Content
Server serves more than one Library. With one Library it goes ahead.

Why: the Default Library does not follow the Calibre GUI. In Calibre's source (`master` at
`b8aaa4e`, read 2026-11-28, not tried on a live server), `/ajax/library-info` reports the first
Library of the server's library map as the default. When the Content Server runs inside the GUI,
that map is sorted once, at GUI startup, by how often each Library was opened, and switching
Libraries in the GUI does not change it. A `calibre_update_book` for Book 7 with no `library` could
therefore overwrite Book 7 of a Library the user is not looking at, and `calibre_update_book` writes
without a Confirmation ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)). The model
almost always holds the Library ID already, from the `find_books` or `get_book` result it acts on.

The refusal keeps the code `library_not_found`, with its own reason and a message that lists the
Library IDs to pass, so the closed set of error codes does not grow. One `LibraryResolver` port
decides which Library a call means, for Read and Write use-cases alike; the caller says whether the
call writes.

## Considered options

- **Writes use the Default Library like reads.** Rejected: the write would land in a Library the
  user may not see, and nothing asks the human first.
- **Allow the Default Library, and name the Library in every write result.** Rejected: the user and
  the model learn of the wrong Library only after the write.
- **A new error code `library_required`.** Rejected: the model's next step is the same as for an
  unknown Library (pass one of the listed Library IDs); only the message differs.

Note of 2027-01-02 ([#701](https://github.com/caelum29/calibre-mcp-next/issues/701)): `CALIBRE_MCP_LIBRARY` names the
Default Library of a read, by Library ID or display name. A write never takes its Library from it. When the Content
Server does not serve the named Library, a read that names none is refused with `library_not_found`, never sent to
another Library. The same ticket drops the Old settings `CALIBRE_MCP_MAX_BOOK_BYTES` and `CALIBRE_MCP_BOARD_STYLE`.
