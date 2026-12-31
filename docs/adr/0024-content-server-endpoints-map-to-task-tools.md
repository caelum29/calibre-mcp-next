---
status: accepted
date: 2026-11-28
---

# Content Server endpoints become tools only where a user task needs them

Amended by [ADR-0025](0025-content-server-writes-own-port-sent-once.md): the `ErrorCode` a refused
`/cdb/cmd` read returns is `write_access_denied`, the same one a refused write returns.
Amended by [ADR-0044](0044-saved-searches-and-virtual-libraries-replace-bundles.md): `saved_searches`
and `virtual_libraries` become one write tool each, and Bundles are not ported.
Amended by [ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md): search by meaning is a
tool of its own, not a `ranking` parameter; this replaces _Semantic search adds no tools_.
Amended by [ADR-0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md): Toolsets are removed.

Decided with Artem in the grilling of [#153](https://github.com/caelum29/calibre-mcp-next/issues/153).
[ADR-0008](0008-narrow-tools-for-host-tool-search.md) removed the tool-count cap but did not say which
parts of the Content Server deserve a tool. The map, one row per endpoint, is
[`docs/content-server-coverage.md`](../content-server-coverage.md). Each fact about Calibre below was
read from the source at `v9.19.0` on 2026-11-27.

## What stays out, and why

- **The web reader's and the browser app's own endpoints** (`/book-manifest`, `/book-file`, reader
  storage and profiles, `/book-set-last-read-position`, `/interface-data/*` except `init`, session
  plumbing, `/web-search`), **OPDS, the old HTML UI and the web assets.** Three reasons: they serve a
  browser program or an e-reader app, not a user task; `/ajax/*` and `/cdb/*` give the same data; and
  Book text is extracted locally ([ADR-0004](0004-extract-book-text-locally.md)), so the reader's
  conversion is not needed. Whether it would give a better Outline is
  [#162](https://github.com/caelum29/calibre-mcp-next/issues/162).
- **"Where did I stop?"** `/book-get-last-read-position` filters by the logged-in Content Server
  user, but the desktop viewer saves positions as user `local`. It would only work for people who
  read in the browser.
- **Library administration:** adding or removing a custom column, `restore_database`, `clone`,
  `backup_metadata`, `catalog`, turning FTS indexing on or off, and FTS reindex. They are rare, they
  change the Library schema or rebuild its database, and Calibre's GUI does them better. The
  `fts_disabled` error already tells the human how to turn FTS on.
- **Setting a cover** (old #599) and **writing Annotations** (old #505). A replaced cover does not go
  to the trash. The model cannot produce the exact CFI position an Annotation needs, and Calibre's
  annotation `remove` is permanent.
- **`/users/change-pw`:** never, because it handles credentials.

## New tools agreed

- **`calibre_list_category_items`** (Read): the Category items of one Category with their Book
  counts, paged and sorted. Each item carries the `calibre_find_books` query that lists its Books, so
  there is no "Books in a Category" tool. An unknown Category answers with the Library's Categories
  and their item counts.
- **`calibre_search_annotations` and `calibre_search_notes`** (Read): two tools because the results
  differ (a highlight inside a Book against a Note on an author or tag). They use `/cdb/cmd/annotations`
  and `/cdb/cmd/notes` (Calibre 9.18+). Only those see the desktop viewer's highlights:
  `/book-get-annotations` returns only the logged-in user's web-reader highlights.
- **Read tools that need Content Server write access.** `/cdb/cmd` accepts a module without write
  access only when the module is marked `readonly`, and `annotations`, `notes`, `trash`,
  `data_files` and `virtual_libraries` are not. Tools that only read through them stay read tools:
  `readOnlyHint: true`, listed whatever the Write gate says. When the Content Server refuses, they
  return their own `ErrorCode`, which tells the human Calibre must allow writes.
- **Write slice 2**, a tracking issue opened after [#30](https://github.com/caelum29/calibre-mcp-next/issues/30):
  - adding a Format (refused when that Format exists);
  - removing a Format (it goes to the trash; always a Confirmation);
  - listing the trash (a read tool) and restoring from it (no Confirmation); permanent delete and
    emptying the trash are never tools;
  - writing a Note (a Confirmation only when it replaces one);
  - `calibre_copy_books` and `calibre_move_books`;
  - converting a Book (`ebook-convert` locally, then upload it as a Format). This is built only after
    MCP Tasks ([#10](https://github.com/caelum29/calibre-mcp-next/issues/10)), because a PDF
    conversion outlasts a client's request timeout.

  Write slice 2 gets its own grilling, which settles the Confirmation of each of these in detail.
  Bundles as Virtual libraries get a grilling of their own.

- **Smaller additions:** a `sort` parameter (newest added first) on `calibre_find_books`. In
  `calibre_get_book`, a Content Server link per Format and for the cover, the same link as the Book
  card's download button ([#24](https://github.com/caelum29/calibre-mcp-next/issues/24)), and the
  list of a Book's data files ([#39](https://github.com/caelum29/calibre-mcp-next/issues/39)). No
  export tool.

## Move without a Confirmation

`calibre_move_books` asks no one. `/cdb/copy-to-library` with `move` deletes the source Book
permanently, not to the trash, which [ADR-0003](0003-confirm-destructive-writes-with-the-human.md)
would treat as destructive. But nothing is lost. The copy carries the Formats, metadata, data files
and Annotations, and keeps the dates. Only the book id is new (a move keeps the uuid, a copy gets a
new one: Calibre passes `preserve_uuid=move` in `srv/cdb.py`, checked on 2026-12-08 for #443), and
Notes stay behind because they belong to authors and tags, not to the Book. Moving the Book back
restores it.

So the tool takes `ids` only, never a `query`, and moves up to about 50 Books per call. A Book that
already exists in the target is returned as data rather than moved, as `calibre_add_books` does; a
repeated call with `allowDuplicate: true` adds a copy. The tool never uses Calibre's
`add_formats_to_existing` with `overwrite`, which overwrites Formats of the target Book. It sets
`destructiveHint: false`, a deliberate exception to ADR-0008's "true for delete", because it removes
nothing that does not survive in the target.

## Semantic search adds no tools

Search by meaning becomes a `ranking` parameter (`keyword`, `meaning`, `hybrid`) of
`calibre_search_full_text` and `calibre_search_in_book`, as ADR-0008 allows for a parameter that only
changes how the same result is ranked. Full-text against semantic search is the pair a model would
confuse most as two tools. If the Semantic slice cannot keep one result shape (Calibre's full-text
hits are per Book, the Index's are per Passage), it splits the tools and says so in its own ADR.

## Calibre versions, Toolsets, eval

- **A tool is listed whatever the Calibre version.** On a Calibre too old for it, a call returns
  `calibre_too_old` with the version it needs, and `calibre_status` shows the Calibre version.
  Hiding tools after a startup probe would break the fixed list of ADR-0008, and Calibre may not be
  running yet when this server starts.
- **Toolsets:** `core` (`calibre_status`, `calibre_list_libraries`, `calibre_find_books`,
  `calibre_get_book`, `calibre_read_book`; never switched off), `reading`, `browse`, `annotations`,
  `trash`, `write`. All are on by default. No new tool is always loaded.
- **Selection eval** ([#25](https://github.com/caelum29/calibre-mcp-next/issues/25)): a PR that adds
  a tool adds at least five cases in Ukrainian, English and Russian, including its most confusable
  neighbour. The likely confusions are Annotations against text search, Notes against Annotations
  (Ukrainian "нотатки" means both), Category items against `calibre_find_books`, and the trash
  against `calibre_find_books`. Proposed gate: the tool's own cases pass at 90% or more in deferred
  mode, and no existing case regresses. #25 sets the final threshold.

## Considered options

- **One tool per endpoint, or one per `/cdb/cmd` command.** Rejected: it mirrors Calibre's internals
  instead of user tasks, the same reason ADR-0008 rejects mode parameters.
- **Annotations from `/book-get-annotations`** (Calibre 5.0+, no write access needed). Rejected: it
  misses the desktop viewer's highlights, which are most of them.
- **Hide tools the running Calibre cannot serve.** Rejected, see the first point of the section
  above.
- **Move as copy plus `calibre_remove_books`, so the source goes to the trash with a Confirmation.**
  Rejected by Artem: the agent should move Books between Libraries freely, and the copy already keeps
  everything.
- **A server-side export of a Book file to a whitelisted folder, linked as a `resource_link`.**
  Deferred: it writes to disk and needs a new setting, while a Content Server link already lets the
  human download the file.
