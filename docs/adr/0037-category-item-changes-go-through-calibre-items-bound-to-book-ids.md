---
status: accepted
date: 2026-11-30
---

# Category item changes go through Calibre's `items`, bound to the Books' ids

Amended by [ADR-0039](0039-update-tools-keep-the-library-spelling-of-every-category-item.md): the
update tools never change an item's case on every Book, so `calibre_update_books` points here when it
writes a value in the Library's spelling instead of the case asked for.

Decided with Artem on 2026-11-30, grilling
[#240](https://github.com/caelum29/calibre-mcp-next/issues/240) (rename or remove a tag, series or
publisher on every Book that carries it; old caelum29/calibre-mcp#503).

[ADR-0035](0035-bulk-updates-write-each-book-and-tags-keep-the-library-spelling.md) keeps
`calibre_update_books` on one `/cdb/set-fields` per Book, at most 500 Books per search. Renaming a
tag that 800 Books carry, or merging two spellings of a publisher, is one action in Calibre's GUI
("Manage tags", "Manage series", …) and should be one Confirmation here.

Calibre 9.18 added `/cdb/cmd/items/0` (`calibredb items`). Read in the source at `v9.19.0` on
2026-11-30 (`src/calibre/db/cli/cmd_items.py`, `Cache.rename_items`, `Cache.remove_items`), not yet run
against a live Library:

- `rename FIELD ITEM NEW_NAME` and `remove FIELD ITEM`, matched regardless of case, inside one write
  lock. A `NEW_NAME` that already exists merges the two items, and the old item's link is dropped.
- An optional search limits the change to the Books it finds. It runs when the command runs, and over
  the Content Server it refuses template searches.
- It returns only the number of Books changed, and sets `last_modified` on each of them.
- Calibre below 9.18 answers `404 No module named: items`.

## Decision

- **Two Write tools: `calibre_rename_category_item` and `calibre_remove_category_item`.** They are
  not a mode of `calibre_update_books`: they act on the Books that carry one Category item, not on a
  Selection of ids, and they report a count, not each Book's outcome
  ([ADR-0008](0008-narrow-tools-for-host-tool-search.md): one job and one result shape per tool).
  Rename and remove are separate tools rather than an `action` parameter. Both set
  `destructiveHint: true`, belong to the `write` Toolset and exist only when the Write gate is on.
- **Parameters:** `field` is Calibre's lookup name (`tags`, `series`, `publisher`, `#genre`), `item`
  the current name in any case, `new_name` (rename only), an optional `query` that limits the change
  to the Books it finds, `library_id` and `confirmation`. Supported Fields: tags, series, publisher
  and text or series custom columns. Any other Field is `invalid_input` with the Library's supported
  Fields. Authors are left to a follow-up, because renaming an author also moves Book folders on disk.
- **Both always ask for a Confirmation** ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)),
  through the same elicitation and in-band paths as `calibre_remove_books`
  ([ADR-0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md)). The Preview
  shows the Field, the item as the Library spells it, the new name, the number of Books and the first
  of them. A rename into an existing name says it merges the two, how many Books already carry that
  name and that the old item's link is dropped; when a query leaves Books with the old item, it says
  that the item and its link stay (decided with Artem on 2026-12-02). A remove says Calibre's trash cannot bring it back.
- **The Confirmation is bound to the Books' ids, not to their `last_modified`.** The signed token
  names the Library, Field, item, new name, query, the number of Books and one digest of their ids.
  On Confirmation the server runs the search for the item again (with the query, if any); a different
  set of Books means nothing is written and a new Preview is returned. `last_modified` is left out
  because Calibre computes each Book's new value itself, under its lock, so no other value of a Book
  is overwritten, and reading every Book's `last_modified` would cost one read per Book.
- **No cap on the number of Books.** No request is made per Book.
- **Outcomes and errors.** A `new_name` equal to the current name is `nothing_to_change` with no
  Confirmation; a change of case alone is a rename. A `new_name` with the Field's separator (a comma
  for tags) is `invalid_input`: splitting one item into several is not offered. No item of that name
  is the new `ErrorCode` `category_item_not_found`, which steers to `calibre_find_books`. Calibre
  below 9.18 is `calibre_too_old` ([ADR-0024](0024-content-server-endpoints-map-to-task-tools.md))
  naming 9.18 and `calibre_update_books` (up to 500 Books per search), never a silent fall-back,
  since the results differ.
- **A remove returns the ids of the Books that lost the item**, so they can be given the item back.
- **`calibre_update_books` points here** when its search finds more than 500 Books, and when a change
  of case reaches Books outside its Selection.

## Considered options

- **A mode of `calibre_update_books`.** One tool fewer, but its result reports each Book, which
  `items` cannot give, and its id Selection does not fit "every Book that carries this tag".
- **One tool with `action: rename | remove`.** ADR-0008 avoids a parameter that changes the side
  effect; a remove deserves a description of its own.
- **Bind the Confirmation to each Book's `last_modified`, as ADR-0035 does.** It guards against an
  overwrite `items` cannot cause, at one read per Book.

## Consequences

Between the second search and the `items` request a Book can still gain or lose the item; that
window is accepted. The Confirmation token gets a third shape beside those of
`calibre_remove_books` and `calibre_update_books`. The first ticket is hitl: it records `items`
rename, merge, remove, rename with a search and a change of case on the Test library, and checks
`last_modified`.
