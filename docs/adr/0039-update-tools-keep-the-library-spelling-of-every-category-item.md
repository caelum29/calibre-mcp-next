---
status: accepted
date: 2026-12-01
---

# Update tools keep the Library spelling of every Category item; a change of case goes through `items`

Decided with Artem on 2026-12-01, grilling
[#287](https://github.com/caelum29/calibre-mcp-next/issues/287) (one lookup of a Category item's
Library spelling, Book count and first ids, before #284 and #240).

Amends [ADR-0035](0035-bulk-updates-write-each-book-and-tags-keep-the-library-spelling.md) (its
bullets "An added tag takes the spelling the Library already uses" and "A change of case is a rename
and reaches the whole Library") and
[ADR-0037](0037-category-item-changes-go-through-calibre-items-bound-to-book-ids.md) (its bullet
"`calibre_update_books` points here").

Calibre keeps one item per name regardless of case for tags, series, publisher, authors and text or
series custom columns: its writers look an item up by its lower-case name (Calibre `v9.19.0`,
`src/calibre/db/write.py`, source read 2026-12-01). Setting another case on one Book renames the
item on every Book that carries it; for an author it also moves those Books' folders on disk. ADR-0035
kept the Library's spelling for added tags only, and let `rename_tags` (#245) and, after #246, a
`tags` replace change the case Library-wide, with the reach counted in the Preview. Since ADR-0037
`calibre_rename_category_item` (#240) renames an item on every Book through Calibre's `items`, so two
tools would do the same Library-wide change.

## Decision

- **`calibre_update_book` and `calibre_update_books` never change an item's case Library-wide.** They
  change only the Books they name. A tag (added, in a replaced list, or the `to` of a rename), series,
  publisher, author or text or series custom column value that the Library already holds in another
  case is written in the Library's spelling. Enumeration custom columns are left out: Calibre keeps
  their case (source read, not live-tested).
- **The model is told in text only.** The Preview of `calibre_update_books` and the result of
  `calibre_update_book` give one line per such value, the Field, the Library's spelling and the one
  asked for, and name `calibre_rename_category_item` for a change of case on every Book. No
  `structuredContent` field: the `calibre_update_books` `outputSchema` is already over the lint's
  limit by exception ([ADR-0010](0010-results-readable-in-both-channels.md)).
- **A change of case alone in `rename_tags` is refused** and steers to `calibre_rename_category_item`,
  and the Preview's `case_renames` goes with it. Both happen in #240, when that tool exists, so there
  is never a time when no tool changes a tag's case.
- **One port gives the Library spelling.** `CategoryItems`, bound in `CalibreCoreModule` and
  implemented in `src/app/` over `ContentServer`, as `LibraryResolver` is
  ([ADR-0026](0026-writes-name-their-library-when-more-than-one-is-served.md)): for a Field and a name
  it returns the Library's spelling (or none), the number of Books that carry the item and the first
  ids, from one search with limit 1 (Calibre's `total_num` does not depend on `num`) and one Book
  summaries read. The Selection or the Book already read gives the spelling first, without a search.
  It does not know the Selection: how many Books are outside one is a domain calculation. Both update
  tools and #240 use it; use-cases do not share async code otherwise
  ([ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md)).
- **One domain function builds the exact query** for an item, used by the port, by
  `calibre_list_category_items` (#182) and by #240: `<field>:"=<name>"` with `\` and `"` escaped.
  Calibre reads a name that starts with `.` after `=` as a hierarchy (`tags:"=.python"` finds
  `python` and every `python.*` tag: 93 Books, the same as `tags:"=python"`, live on 2026-12-01), so
  such a name gets an anchored regex, `tags:"~^\.net$"` with the name's regex characters escaped,
  which Calibre also matches regardless of case (live).

## Considered options

- **Keep ADR-0035: write as given and count the reach in the Preview** (#284 as first briefed). The
  human sees the count, but a tool named by its Selection changes Books outside it, every replaced
  value costs a second search for the count, and two tools rename Library-wide. Rejected.
- **Tags only, in `calibre_update_books` only.** Smaller, but series, publisher, authors and custom
  columns rename the same way, an author with folder moves, and `calibre_update_book` writes them as
  given too. Rejected.
- **Keep the lookup inside `update-books.ts` until #240.** `calibre_update_book` needs the spelling
  too, so two use-cases need it at once. Rejected.

## Consequences

#284 builds the port, the query function and the rule in `calibre_update_books` for every Category
Field; [#318](https://github.com/caelum29/calibre-mcp-next/issues/318) does the same in
`calibre_update_book`. #240 drops the change of case from `rename_tags` and `case_renames`, and
`calibre_update_books` points to `calibre_rename_category_item` when it writes a value in the
Library's spelling instead of the case asked for. Each value a Book does not already carry costs one
search.
