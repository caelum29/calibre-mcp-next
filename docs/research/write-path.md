# Write path: Content Server HTTP vs `calibredb`

Status: research note, 2026-11-25. Accepted as [ADR-0002](../adr/0002-writes-over-content-server-http.md). Basis: calibre source at
[`2977900`](https://github.com/kovidgoyal/calibre/tree/297790066652cbef004680f00614d3ea3baf359b)
(version 9.19.0, `src/calibre/srv/`), and the write calls in `caelum29/calibre-mcp` (read-only reference).

## Today (calibre-mcp)

Reads go over Content Server HTTP. Every write spawns
`calibredb --with-library http://host:port/#<libId>`:

| Write                               | `calibredb` subcommand        |
| ----------------------------------- | ----------------------------- |
| Update metadata, identifiers, cover | `set_metadata`                |
| Add a book from a path              | `add`                         |
| Add a format when merging           | `add_format --dont-replace`   |
| Remove books (remove, merge)        | `remove`                      |
| Saved searches (bundles)            | `saved_searches add/remove`   |
| Notes, annotations                  | `notes`, `annotations export` |

`calibredb` in this mode is only an HTTP client: it POSTs to the server's
`/cdb/cmd/{which}/{version}` route, and the server runs the same
`calibre.db.cli.cmd_<which>.implementation()` against the library it already has open.
So the GUI-concurrency safety comes from the server, not from `calibredb`.

The cost of the spawn: a Python process per write (slow cold start), a dependency on a local
calibre install whose version must match the server, argv quoting (`calibredbArgv` and its `--`
guard), and text parsing of stdout to learn what happened.

## What the Content Server accepts directly

All routes below take `POST` and pass the server's write check (`Context.check_for_write_access`):
either a logged-in user who is not read-only, or an anonymous request from a trusted address
(`--enable-local-write` + localhost, or `--trusted-ips`). That is the same check `calibredb`
already passes today, so no new server setting is needed. All refuse users with per-library
restrictions.

| Route (`srv/` file)                                                                       | Does                                                                                                                                                                                                      | Body                                                                 | Returns                                                         |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------- |
| `/cdb/set-fields/{book_id}/{library_id}` (`cdb.py`)                                       | Set any fields, including custom `#cols`, `identifiers`, `languages` (names or codes); `cover` (base64 JPEG/PNG data URL, `null` removes); `added_formats` `[{ext, data_url}]`; `removed_formats` `[FMT]` | JSON or msgpack `{changes, loaded_book_ids?, all_dirtied?}`          | `{book_id: book_as_json}`: the book as stored after the write   |
| `/cdb/set-cover/{book_id}/{library_id}` (`cdb.py`)                                        | Replace the cover                                                                                                                                                                                         | raw image bytes                                                      | ids whose metadata changed                                      |
| `/cdb/add-book/{job_id}/{add_duplicates}/{filename}/{library_id}` (`cdb.py`)              | Add a new book from one file; runs import plugins and reads embedded metadata                                                                                                                             | raw file bytes                                                       | `{book_id, title, authors, languages}` or `{duplicates: [...]}` |
| `/cdb/delete-books/{ids}/{library_id}` (`cdb.py`)                                         | Remove books (`remove_books`, default not permanent, i.e. to calibre's trash)                                                                                                                             | none                                                                 | `{}`                                                            |
| `/cdb/copy-to-library/{target}/{library_id}` (`cdb.py`)                                   | Copy or move books between libraries, with duplicate handling                                                                                                                                             | `{book_ids, move?, duplicate_action?, automerge_action?}`            | per-book `{ok, payload}`                                        |
| `/metadata-download/start`, `/start-covers`, `/status`, `/cover` (`metadata_download.py`) | Run calibre's metadata and cover sources server-side; returns results only, nothing is written until a `set-fields` call                                                                                  | `{title?, authors?, identifiers?, comments?, metadata_download_id?}` | job id, then results / cover JPEGs                              |
| `/conversion/start/{book_id}` + `/conversion/status/{job_id}` (`convert.py`)              | Convert a format; the output is added to the book                                                                                                                                                         | `{input_fmt, output_fmt, options}`                                   | job id, then status                                             |
| `/book-update-annotations/{library_id}/{book_id}/{fmt}` (`books.py`)                      | Merge annotations                                                                                                                                                                                         | JSON map                                                             | empty                                                           |
| `/fts/reindex`, `/fts/indexing` (`fts.py`)                                                | Full-text index control                                                                                                                                                                                   |                                                                      |                                                                 |
| `/cdb/cmd/{which}/{version}` (`cdb.py`)                                                   | Any `calibredb` subcommand: `set_metadata`, `add_format`, `remove_format`, `saved_searches`, `notes`, `set_custom`, `embed_metadata`, `virtual_libraries`, `trash`, …                                     | JSON/msgpack positional args of `implementation()`                   | `{result}` or `{err, tb}`                                       |

The 9.19 feature ("Content server: Allow downloading metadata and covers in the book metadata
editor", `Changelog.txt` 9.19.0, commit `bd52a6d` on 2026-11-09) is the `/metadata-download/*`
group. It downloads; it does not save. Saving from the web editor was already `set-fields`, which
predates 9.19 (it is older than the 2026-10 history we fetched; its first version is unconfirmed).

Not covered by any typed route, only by `/cdb/cmd`: saved searches, notes, virtual libraries,
custom-column management, `embed_metadata`, trash restore.

## Approaches for the rewrite

**A. Keep spawning `calibredb`.** Known to work, already reproduced against a running GUI.
Keeps the Python cold start, the local-install and version-match requirement, argv quoting and
stdout parsing. Can't run where only the server is reachable.

**B. Typed web-editor routes (`set-fields`, `add-book`, `delete-books`, `set-cover`,
`metadata-download`, `conversion`) from Node `fetch`.** No spawn, no local calibre needed.
`set-fields` replies with the stored book, which is the confirmation the "never report a
committed write as failed" rule needs, without a second read. These routes are what calibre's own
browser UI calls, so they are kept working, but they are undocumented and unversioned.
`add-book` takes file bytes, so the `CALIBRE_MCP_ADD_ROOTS` path check stays on our side before
upload. Gaps: saved searches, notes, custom-column admin.

**C. `/cdb/cmd/{which}/{version}` directly from Node.** Same coverage as `calibredb`, no spawn.
The args are the positional parameters of each `implementation()`, an internal contract: a change
bumps the module `version` and the old version gets 404. calibre-mcp already relies on that 404
for its write-access probe (`/cdb/cmd/set_metadata/999`). Writing the arg shapes means reading GPL
source to learn the contract, which the clean-room rules allow, but not translating it.

## Recommendation

B as the default write path, C for the gaps B does not cover, A not at all.

- Metadata, identifiers, tags, custom columns, cover, add/remove format: `set-fields` (one call,
  returns the stored book).
- Add book: `add-book`; duplicates come back as data, so the tool can steer instead of failing.
- Remove: `delete-books` (goes to calibre's trash).
- Recover metadata: `metadata-download` on 9.19+, then `set-fields`; below 9.19, fall back to
  external lookups (ISBN APIs) done in Node.
- Saved searches, notes, virtual libraries: `/cdb/cmd` at version 0, behind a startup probe per
  module so a version bump becomes a clear `calibre_too_old` error, not a crash.

Open questions to settle with a live probe before building: auth mode (digest vs basic) when users
are enabled; body-size limits for large `add-book` uploads; whether a `set-fields` write to a book
the GUI has open in its edit dialog is overwritten when that dialog saves.
