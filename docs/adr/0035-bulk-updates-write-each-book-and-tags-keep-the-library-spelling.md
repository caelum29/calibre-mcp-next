---
status: accepted
date: 2026-11-30
---

# Bulk updates write each Book, and an added tag keeps the Library's spelling

Amended by [ADR-0039](0039-update-tools-keep-the-library-spelling-of-every-category-item.md): every
Category item value, not only an added tag, keeps the Library's spelling in both update tools, and a
change of case on every Book goes through `calibre_rename_category_item` instead of `rename_tags`.

Decided with Artem on 2026-11-30, grilling
[#35](https://github.com/caelum29/calibre-mcp-next/issues/35) (`calibre_update_books`: one change to
many Books, with `add_tags`, `remove_tags` and `rename_tags`).

Calibre 9.18 added an `items` command (`/cdb/cmd/items/0`) that renames or removes a tag on every
Book, or on the Books a search selects, in one request under one write lock. It returns only the
number of Books changed, runs its search when it runs, and has no add.

## Decision

- **`calibre_update_books` writes each Book of the Selection with its own `/cdb/set-fields`**, for
  every operation, `remove_tags` and `rename_tags` included. The server reads each Book's tags,
  computes the new list and sends the whole list, because `set-fields` replaces a Field
  ([`docs/research/write-path.md`](../research/write-path.md)). So each Book gets its own outcome
  (`applied`, `unchanged`, `failed`, `not_attempted`), the Confirmation stays bound to each Book's
  `last_modified` ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)), and any Calibre
  version works.
- **An added tag takes the spelling the Library already uses.** Calibre keeps one tag per name
  regardless of case, and setting a different case on one Book renames that tag on every Book of
  the Library. So `add_tags: ["python"]` writes the Library's `Python`, as the old server's
  `tag-spelling` did (caelum29/calibre-mcp#332).
- **A change of case is a rename and reaches the whole Library.** `rename_tags` from `python` to
  `Python` cannot stay inside the Selection, so the Preview says that the tag changes on every Book
  that carries it and how many of those are outside the Selection.

- **A search Selection is bound by a digest, an id Selection by its list.** A Selection named by
  `book_ids` holds at most 50 Books and its Confirmation carries each id and `last_modified`, as in
  `calibre_remove_books`. A Selection named by a `query` holds at most 500 Books; its Confirmation
  carries the query, the number of Books and one digest of every (Book id, `last_modified`) pair,
  all signed. On Confirmation the server runs the query again: a Book that was added, left or changed
  since the Preview means nothing is written. The Preview of a search shows the query, the count and
  the first Books, so the human confirms "this tag on these 300 Books" without reading 300 titles.

## Considered options

- **`items` for `remove_tags` and `rename_tags`, `set-fields` for the rest.** Atomic and fast on
  thousands of Books, but it reports only a count, its search can reach a Book that started to match
  after the Preview, and it needs Calibre 9.18. Rejected for #35; a Library-wide rename through it
  is [#240](https://github.com/caelum29/calibre-mcp-next/issues/240) (old caelum29/calibre-mcp#503).
- **One cap for both Selections.** 50 Books, as in `calibre_remove_books`: every Preview stays
  readable, but renaming a tag on 300 Books takes six Confirmations. Rejected for a search after
  Artem asked why a query needs the cap, since the digest keeps its Confirmation small.

## Consequences

The search Confirmation has a second token shape beside the one `calibre_remove_books` issues. Up
to 500 `set-fields` requests run one after another in one call; whether every client waits that
long was not checked on 2026-11-30. The tool sets `destructiveHint: true` although `add_tags`
alone is additive ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)): a hint covers the tool,
not one call, and the same tool removes tags and replaces Fields.
