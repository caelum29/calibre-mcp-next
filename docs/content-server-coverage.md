# Content Server coverage

One row per Calibre Content Server endpoint and what this server does with it. The reasons behind
each verdict are in [ADR-0024](adr/0024-content-server-endpoints-map-to-task-tools.md). The
endpoints were read from `kovidgoyal/calibre` `src/calibre/srv/*.py` (`@endpoint` decorators) at
`v9.19.0` on 2026-11-27, and the first inventory was
[#153](https://github.com/caelum29/calibre-mcp-next/issues/153). Method is GET unless noted, and
**W** marks an endpoint that needs Content Server write access.

Update a row in the PR that changes its verdict or the tool that uses it.

| Verdict  | Meaning                                                              |
| -------- | -------------------------------------------------------------------- |
| used     | a tool on `main` calls it                                            |
| planned  | agreed in ADR-0024 or ADR-0037; a ticket or tracking issue builds it |
| later    | agreed as useful, not scheduled                                      |
| internal | serves the web reader, browser app or e-readers; never a tool        |
| never    | no tool, for the reason given                                        |

## Metadata and search (`srv/ajax.py`)

| Endpoint                                        | Purpose                                   | Verdict | Tool or note                                                                                                  |
| ----------------------------------------------- | ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| `/ajax/library-info`                            | Library ids and names, default Library    | used    | `calibre_list_libraries`, `calibre_status`                                                                    |
| `/ajax/search/{library_id}`                     | Calibre query to ranked book ids, paged   | used    | `calibre_find_books`; `sort` (newest added) planned                                                           |
| `/ajax/books/{library_id}?ids=`                 | Metadata of many Books                    | used    | `calibre_find_books`                                                                                          |
| `/ajax/book/{book_id}/{library_id}`             | Metadata of one Book                      | used    | `calibre_get_book`                                                                                            |
| `/ajax/categories/{library_id}`                 | Category names and urls, no counts        | planned | `calibre_list_category_items`: the list of Categories for an unknown Category                                 |
| `/ajax/category/{encoded_name}/{library_id}`    | Category items with counts, paged, sorted | planned | `calibre_list_category_items`; "did you mean" ([#38](https://github.com/caelum29/calibre-mcp-next/issues/38)) |
| `/ajax/books_in/{category}/{item}/{library_id}` | Book ids of one Category item             | never   | a `calibre_find_books` query does it; each Category item carries that query                                   |

## Book files, reader state, Annotations, Notes (`srv/books.py`, `srv/content.py`)

| Endpoint                                                           | Purpose                                     | Verdict  | Tool or note                                                                                                                                                                                         |
| ------------------------------------------------------------------ | ------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/get/{what}/{book_id}/{library_id}`                               | A Format file, or `cover` / `thumb`         | used     | Format download for local extraction; `thumb` covers for the Cover board and Book card, whose download buttons use `/get/{FORMAT}/…` ([#24](https://github.com/caelum29/calibre-mcp-next/issues/24)) |
| `/book-get-annotations/{library_id}/{which}`                       | Web-reader highlights of the logged-in user | never    | misses the desktop viewer's highlights; `/cdb/cmd/annotations` instead                                                                                                                               |
| `/book-update-annotations/…` POST W                                | Write Annotations                           | never    | the model cannot give a CFI position                                                                                                                                                                 |
| `/book-get-last-read-position/{library_id}/{which}`                | Reading position of the logged-in user      | never    | desktop viewer positions are user `local`; works only for browser readers                                                                                                                            |
| `/book-set-last-read-position/…` POST W                            | Save the reading position                   | internal | web reader                                                                                                                                                                                           |
| `/book-get-storage/…`, `/book-set-storage/…` POST W                | Per-book reader storage                     | internal | web reader                                                                                                                                                                                           |
| `/book-manifest/{book_id}/{fmt}`                                   | Converts a Book for the web reader          | internal | Book text is extracted locally (ADR-0004); Outline quality is [#162](https://github.com/caelum29/calibre-mcp-next/issues/162)                                                                        |
| `/book-file/{book_id}/{fmt}/{size}/{mtime}/{name}`                 | One file of that conversion                 | internal | as above, [#162](https://github.com/caelum29/calibre-mcp-next/issues/162)                                                                                                                            |
| `/get-note/…`, `/get-note-from-item-val/…`, `/get-note-resource/…` | One Note on an item (Calibre 7.0+)          | planned  | may serve `calibre_search_notes` for a single item without write access                                                                                                                              |
| `/set-note/{field}/{item_id}/{library_id}` POST W                  | Write a Note                                | planned  | Write slice 2; a Confirmation when it replaces a Note                                                                                                                                                |
| `/data-files/get/{book_id}/{relpath}/{library_id}`                 | One data file of a Book (Calibre 7.23+)     | later    | the list goes into `calibre_get_book` ([#39](https://github.com/caelum29/calibre-mcp-next/issues/39)); no reading tool yet                                                                           |
| `/data-files/upload/…`, `/data-files/remove/…` POST W              | Add or remove data files                    | later    |                                                                                                                                                                                                      |
| `/reader-profiles/get-all`, `/reader-profiles/save` POST           | Web reader display profiles                 | internal | web reader                                                                                                                                                                                           |
| `/reader-background/…`, `/mathjax/…`                               | Web reader assets                           | internal | web reader                                                                                                                                                                                           |

## Full-text search (`srv/fts.py`)

| Endpoint                                     | Purpose                                     | Verdict | Tool or note                                                             |
| -------------------------------------------- | ------------------------------------------- | ------- | ------------------------------------------------------------------------ |
| `/fts/search`                                | Library-wide search, with indexing progress | used    | `calibre_search_full_text`; returns 428 when FTS is off (`fts_disabled`) |
| `/fts/snippets/{book_ids}`                   | Snippets for matched Books                  | used    | `calibre_search_full_text`                                               |
| `/fts/indexing` POST W                       | Turn FTS indexing on or off (a setter only) | never   | administration; the `fts_disabled` error tells the human how             |
| `/fts/reindex` POST W, `/fts/disable` POST W | Rebuild or drop the FTS index               | never   | administration (old #455)                                                |

## Writes (`srv/cdb.py`)

| Endpoint                                                            | Purpose                               | Verdict | Tool or note                                                                                                                                                                                                                            |
| ------------------------------------------------------------------- | ------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/cdb/set-fields/{book_id}/{library_id}` W                          | Metadata, identifiers, cover, Formats | used    | `calibre_update_book` ([#32](https://github.com/caelum29/calibre-mcp-next/issues/32)), `calibre_update_books` ([#35](https://github.com/caelum29/calibre-mcp-next/issues/35)); add or remove a Format in Write slice 2; never the cover |
| `/cdb/add-book/{job_id}/{add_duplicates}/{filename}/{library_id}` W | Add a Book from an uploaded file      | planned | `calibre_add_books` ([#33](https://github.com/caelum29/calibre-mcp-next/issues/33)); the upload of a converted Format later                                                                                                             |
| `/cdb/delete-books/{book_ids}/{library_id}` W                       | Move Books to Calibre's trash         | planned | `calibre_remove_books` ([#34](https://github.com/caelum29/calibre-mcp-next/issues/34))                                                                                                                                                  |
| `/cdb/set-cover/{book_id}/{library_id}` W                           | Set a cover from uploaded bytes       | never   | a replaced cover is not trashed (old #599)                                                                                                                                                                                              |
| `/cdb/copy-to-library/{target_library_id}/{library_id}` W           | Copy or move Books to another Library | planned | `calibre_copy_books`, `calibre_move_books` in Write slice 2; move without a Confirmation (ADR-0024)                                                                                                                                     |
| `/cdb/cmd/{which}/{version}`                                        | Runs a `calibredb` command, see below | used    | per command                                                                                                                                                                                                                             |

### `/cdb/cmd` commands (`db/cli/cmd_*.py`)

`readonly` means the command runs without Content Server write access.

| Command                                                   | `readonly` | Verdict | Tool or note                                                                                                                                                                                                               |
| --------------------------------------------------------- | ---------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `annotations` (Calibre 9.18+, version 1)                  | no         | planned | `calibre_search_annotations`                                                                                                                                                                                               |
| `notes` (9.18+)                                           | no         | planned | `calibre_search_notes`                                                                                                                                                                                                     |
| `trash` (9.18+)                                           | no         | planned | Write slice 2: list (a read tool), restore; never `delete` or `empty`                                                                                                                                                      |
| `add_format`, `remove_format`                             | no         | planned | Write slice 2; a removed Format goes to the trash                                                                                                                                                                          |
| `data_files` (9.18+)                                      | no         | later   | with [#39](https://github.com/caelum29/calibre-mcp-next/issues/39) if the typed routes fall short                                                                                                                          |
| `saved_searches`, `virtual_libraries` (9.18+)             | no         | later   | the Bundles grilling decides                                                                                                                                                                                               |
| `check_library`                                           | no         | later   | Library health, with the port of the quality report                                                                                                                                                                        |
| `embed_metadata`                                          | no         | later   | a write of metadata into the Book files                                                                                                                                                                                    |
| `export`                                                  | yes        | later   | only if a file export is ever needed                                                                                                                                                                                       |
| `list`, `search`, `show_metadata`, `list_categories`      | yes        | never   | `/ajax/*` gives the same data                                                                                                                                                                                              |
| `add`, `remove`                                           | no         | never   | the typed `/cdb/*` routes above do this                                                                                                                                                                                    |
| `set_metadata` (probe at version 999 only)                | no         | used    | `calibre_status`: the Write access probe ([#223](https://github.com/caelum29/calibre-mcp-next/issues/223)), refused (403) or answered 404 for the version before anything runs; never as a write: `/cdb/set-fields` writes |
| `fts_index`, `fts_search`                                 | no / yes   | never   | `/fts/*` covers search; indexing is administration                                                                                                                                                                         |
| `set_custom`                                              | no         | never   | `/cdb/set-fields` writes custom columns                                                                                                                                                                                    |
| `custom_columns`                                          | yes        | never   | `/interface-data/init` gives the field metadata                                                                                                                                                                            |
| `add_custom_column`, `remove_custom_column`               | no         | never   | changes the Library schema; removing loses every value                                                                                                                                                                     |
| `restore_database`, `clone`, `backup_metadata`, `catalog` | mixed      | never   | database administration; Calibre's GUI does it                                                                                                                                                                             |
| `items` (9.18+)                                           | no         | used    | `calibre_rename_category_item`, `calibre_remove_category_item` ([ADR-0037](adr/0037-category-item-changes-go-through-calibre-items-bound-to-book-ids.md), [#240](https://github.com/caelum29/calibre-mcp-next/issues/240)) |

What `items` does on authors (Book folders, `author_sort`, author order) was recorded live on Calibre
9.19.0: [findings](research/write-path.md#7-authors-renamed-with-items).

## Browser UI, OPDS and the rest (`srv/code.py`, `srv/opds.py`, `srv/legacy.py`, `srv/content.py`, `srv/users_api.py`)

| Endpoint                                                                                                        | Purpose                              | Verdict  | Tool or note                   |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------- | ------------------------------ |
| `/interface-data/init`                                                                                          | Startup data of the browser app      | used     | `calibre_status`               |
| `/interface-data/books-init`, `/more-books` POST, `/get-books`, `/book-metadata/{book_id}`, `/newly-added`      | Book lists for the browser app       | internal | `/ajax/*` give the same data   |
| `/interface-data/tag-browser`, `/browse-field/{field}`, `/field-names/{field}`, `/field-id-map/{field}`         | Tag browser for the browser app      | internal | `/ajax/category` is the source |
| `/interface-data/update/…`, `/interface-data/set-session-data` POST, `/ajax-setup`, `/console-print` POST       | Browser app session plumbing         | internal |                                |
| `/web-search/{book_id}/{field}/{item_val}`                                                                      | Redirect to a web search             | internal |                                |
| `/opds`, `/opds/navcatalog/…`, `/opds/category/…`, `/opds/categorygroup/…`, `/opds/fts`, `/opds/search/{query}` | OPDS catalog for e-reader apps       | internal | same data as `/ajax/*`         |
| `/mobile`, `/browse/…`, `/stanza/…`, `/legacy/get/…`, `/legacy/book/…`                                          | Old HTML UI                          | internal |                                |
| `/`, `/static/…`, `/icon/…`, favicons, `/manifest.json`, `/service_worker.js`, `/robots.txt`, `/index.js.map`   | Web app assets                       | internal |                                |
| `/users/change-pw` POST                                                                                         | Change the signed-in user's password | never    | credentials                    |
