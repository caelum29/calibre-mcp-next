---
status: accepted
date: 2026-12-08
---

# A Book merge rebuilds Calibre's GUI merge from Content Server steps, with the trash last

Decided with Artem on 2026-12-08, grilling
[#445](https://github.com/caelum29/calibre-mcp-next/issues/445#issuecomment-7527922328) (Q6–Q10,
Q12, Q13, Q16).

Calibre merges Books only in its GUI ("Merge book records"): `merge_book_metadata` and
`merge_extra_files` run inside the desktop app. The Content Server has no merge route, `calibredb` has no merge command, and the
browser UI has none either (Calibre master `934dbc1`, 9.20.0: `srv/cdb.py`, the 31 commands in
`db/cli/`, `src/pyj`). The one server-side "merge", `/cdb/copy-to-library` with
`duplicate_action=add_formats_to_existing`, adds a Book's files to a Book with the exact same title and
authors in **another** Library, and with `move=true` deletes the source permanently. The Old server
rebuilt the merge from `calibredb add_format`, `set_metadata` and `remove`, a route this server no
longer has ([ADR-0002](0002-writes-over-content-server-http.md)).

## Decision

- **`calibre_merge_books` rebuilds the GUI's full merge** from Content Server steps: the Source Books'
  Formats the Target Book lacks (the Target Book's copy wins), the Field changes, the Data files (a name
  clash is renamed), then the Source Books to Calibre's trash. One mode only; the GUI's "keep sources"
  and "formats only" are not ported.
- **Field rules are the GUI's, read from its behaviour** (clean-room, never translated): title, authors
  (`Unknown` counts as empty), publisher, rating, series with its index and pubdate are filled from the
  first Source Book that has one when the Target Book's is empty; tags are a union; comments are joined
  with a blank line; identifiers are a union where the Target Book's value wins; the cover is taken when
  the Target Book has none. Beyond the GUI, as the Old server did, custom columns merge too: a
  multi-value column is a union, a comments column is joined, any other is filled when empty.
  Languages are left as the Target Book has them. Annotations do not move (#481).
- **The trash is always the last step.** A failed step stops the steps after it, so a Source Book is
  never trashed before its Formats, Fields and Data files are on the Target Book. A result after some
  step was written is not an error: it lists what was done, and an unanswered step is checked by one
  read ([ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)). A re-run makes a new Preview,
  which shows what is already on the Target Book, and only finishes the rest.
- **One Confirmation for the whole plan**, as for `calibre_remove_books`
  ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)): the Preview lists every Format
  that moves or is dropped (with sizes), every Field change, the cover, the Data files and the Source
  Books to be trashed, and is bound to every Book's `last_modified`. One Target Book and at most 10
  Source Books per call, all in one Library.
- **`calibre_merge_books` belongs to the Curation Slice but sits in the `write` Toolset and
  `WriteModule`**, so [ADR-0041](0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)'s
  rule that Curation tools only propose keeps no exception: `calibre_find_duplicates` (Toolset
  `curation`) proposes a Target Book, and the merge is the write.
- Which route moves a Format (`/cdb/set-fields` `added_formats`, base64 inside JSON, or `/cdb/cmd
  add_format`) is settled by a live probe with a large PDF before the tool is built.

## Considered options

- **Wait for a merge route in Calibre.** None is announced; until then the only way to merge is the
  GUI, which a model cannot drive.
- **`/cdb/copy-to-library` into the same Library.** Matches only the exact title and authors, so it
  misses Duplicates such as Books 327 and 1429 of Programming Books ("AI" vs "Ai"), merges no metadata,
  and deletes permanently with `move=true`.
- **Keep the GUI's three modes.** "Keep sources" leaves the Duplicates in the Library, and "formats
  only" differs from the full merge only in Fields the Target Book has empty; the Source Books are in the
  trash either way.
- **Merge Fields only as the GUI does.** Custom columns of the Source Books would be lost silently; the
  Test library alone has nine.

## Consequences

The GUI's rules are re-implemented, so a later Calibre change to its merge is not followed by itself;
the rules live in one domain module with tests that say what the GUI does. A merge that stops midway
leaves the Target Book with more than it had and every Source Book still in the Library, never less.
