---
status: accepted
date: 2026-11-30
---

# This server writes an ISBN as ISBN-13

Decided with Artem on 2026-11-30, grilling [#232](https://github.com/caelum29/calibre-mcp-next/issues/232).
An ISBN-10 and the ISBN-13 made from it (`978`, the first nine digits, a new check digit) are the
same ISBN. Calibre stores an `isbn` identifier as it is given: it strips no hyphens and converts
nothing (`clean_identifier` in Calibre's `db/write.py`), so a Library holds both forms, with and
without hyphens. Artem's Programming Books Library held 824 ISBNs on that day: 7 ISBN-10, one with
hyphens.

## Decision

Wherever this server writes the `isbn` identifier, a checksum-valid ISBN-10 is written as its
ISBN-13, and every ISBN it writes loses its hyphens and spaces:

- `calibre_add_books` writes the ISBN it found in the file's text as ISBN-13, and turns an ISBN-10
  that Calibre took from the file's embedded metadata into its ISBN-13 in the same metadata fix.
- `calibre_update_book` writes an `isbn` the call sets as ISBN-13.
- An ISBN that fails its checksum is written as given. Checking it is not this decision.
- ISBNs already in the Library are not rewritten by the server on its own; `calibre_update_book`
  rewrites one when the user asks. `calibre_update_books` sets no identifiers, since it gives every
  Book of its Selection the same value
  ([#35](https://github.com/caelum29/calibre-mcp-next/issues/35) grilling, 2026-11-30).

Reading stays tolerant of both forms: the duplicate check before an add searches the Library for the
ISBN-10 and the ISBN-13 of the file's ISBN, since the Library keeps the ISBN-10s written before this
decision and by other tools.

## Considered options

- **Write the form the book prints.** Keeps the file's own text, and was the behaviour of #33.
  Rejected by Artem: one form in what this server writes is simpler to read and to compare, and the
  conversion loses nothing, since the ISBN-10 can be computed back from a `978` ISBN-13.
- **Rewrite every ISBN-10 in the Library.** Rejected: the server does not change Books the user did
  not ask it to change.

## Consequences

A Book added or updated through this server can show an ISBN-13 that the book itself does not print.
An ISBN-13 starting with `979` has no ISBN-10 form; it is written and searched as it is. A read-back
after an Unconfirmed write ([ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)) compares
the stored value with the ISBN-13 the call wrote, not with the form the model sent.
