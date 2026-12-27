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
group. Its live probe (#457, Calibre 9.20, 2026-12-08) is in
[metadata-download.md](metadata-download.md): a lookup is a job for one Book, polled, needing write
access, and taking tens of seconds. It downloads; it does not save. Saving from the web editor was
already `set-fields`, which predates 9.19 (it is older than the 2026-10 history we fetched; its first
version is unconfirmed).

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

## Live probe

2026-11-29, Calibre 9.19.0 (`Server: calibre 9.19.0`), macOS, for
[#31](https://github.com/caelum29/calibre-mcp-next/issues/31). Every server was a standalone
`calibre-server` (through the `calibre-debug` wrapper of [docs/test-library.md](../test-library.md),
since the GUI was running) on its own disposable copy of the Test library, on loopback. The answers
of Settle 4 are recorded: `WRITE_TARGETS` in `test/fakes/record-targets.ts`, checked by
`test/fakes/write-recordings.test.ts`.

### 1. Auth

- **Users enabled** (`--enable-auth`, `--auth-mode auto`, plain HTTP): a `set-fields` POST with
  digest credentials is answered 200. The same POST with basic credentials is answered **400
  `Unsupported authentication method`**, not 401, and so is a basic GET of `/ajax/library-info`. A
  POST without credentials gets 401 with an empty body and
  `WWW-Authenticate: Digest realm="calibre", nonce="…", algorithm="MD5", qop="auth"`; a wrong
  digest password gets 401 again. This confirms ADR-0025: `auto` is digest over plain HTTP, for
  writes as for reads.
- **`--auth-mode basic`**: the same POST with basic credentials is answered 200; without
  credentials it gets 401 with `WWW-Authenticate: Basic realm="calibre", charset="UTF-8"`, and a
  client that offers only digest gets that Basic challenge again (401). A write accepts exactly
  the one scheme the server challenges with, so the transport's login from the challenge holds.
- **Read-only user** (digest): 403 `The user reader does not have permission to make changes`, for
  `set-fields` and for `/cdb/cmd/trash`.
- **Anonymous from localhost**: with `--enable-local-write` and no auth, every write below is
  answered. Without it, 403 `Anonymous users are not allowed to make changes` (recorded).

### 2. `add-book` upload limit

- Under the default limit (500 MB) a 56 MB PDF (Book 13, standing in for the ~50 MB one) was added
  in 0.7 s, and a 200 MB file of zero bytes named `.pdf` (no real PDF that large is at hand) in
  3.4 s with curl, 3.2 s with Node `fetch`.
- The option is `--max-request-body-size`, in MB, a float. A body of exactly the limit is
  accepted; one byte more gets **413** `The entity sent with the request exceeds the maximum
  allowed bytes (<bytes>).`, `text/plain`, `Connection: close` (recorded at 0.001 MB = 1048 bytes).
- Calibre sends the 413 from the `Content-Length` header, before it reads the body, and closes the
  connection. A client still sending the body can see **ECONNRESET instead of the 413**: with a
  1 MB limit, Node `fetch` got the 413 for some bodies of 1.0 to 1.6 MB and ECONNRESET for others,
  in no fixed pattern, and ECONNRESET for the one 2 MB and the one 8 MB body tried. curl, which sends
  `Expect: 100-continue` for large bodies, got the 413 every time. A body that fits in the socket
  buffers (5.5 KB against 1048 bytes) got the 413 in 30 of 30 tries.
- Calibre does not check what it is given: 1 MB of zero bytes named `big.pdf` was added as a Book
  titled `big` by `Unknown`.

### 3. GUI edit dialog against a `set-fields` write

Run by Artem in the Calibre 9.19.0 GUI, which had a disposable copy of the Test library open, and its
own Content Server (port 8080, local writes on):

1. Book 3 opened in the edit-metadata dialog, its tags `Fiction, Detective, Short stories, Classic`.
2. With the dialog open, `set-fields` over HTTP set the tags to `["probe-http"]` (200, the stored
   Book with that tag).
3. In the dialog only Publisher was changed (to `test`), then OK.
4. A read of Book 3 over HTTP: tags `['probe-http']`, publisher `test`.

**The HTTP write is not overwritten** when the dialog saves a change to another field: the dialog
did not write back the stale tags it had loaded. Not tried: saving the dialog with no change, and
editing the same field (tags) in the dialog, which would be the dialog's own, later write of it.

### 4. Response shapes

- **`set-fields`**: 200 JSON `{"<book id>": <the Book as stored>}`. A field is replaced, not
  merged: `{"changes": {"tags": ["probe"]}}` left Book 3 with the one tag `probe`.
- **`add-book`**, new: `{title, authors, languages, filename, id, book_id}`, where `id` echoes the
  job id of the path and `title`/`authors` are read from the file. With `add_duplicates` `n` and the
  same EPUB again: the same keys without `book_id`, plus `duplicates: [{title, authors}]`; the Book
  count stays the same (13 before and after).
- **`delete-books`**: 200 `{}`, and the Book is in Calibre's trash: `/cdb/cmd/trash/0` with
  `["list"]` answers `{"result": [true, [[[id, title, author, mtime, formats, …], …], []]]}`. The
  Test library's trash already holds ids 1, 2 and 6, removed while it was built. A delete of a Book
  that does not exist is also 200 `{}`: Calibre does not report it.
- **Refused for lack of write access**: 403 `text/plain` with the reason as the body (above). The
  `/cdb/cmd` modules that need write access even to read, `annotations` (version 1), `notes`,
  `saved_searches` and `trash` (version 0), refuse with the same 403 and text: Calibre checks write
  access before it reads the module version or the arguments. `list` (a read-only module) answers
  without write access, and an exception inside a module comes back as 200 `{"err", "tb"}`, not as
  an HTTP error. Recorded: the anonymous 403 for `set-fields` and for `saved_searches`. The
  read-only user's 403 and the 401 on a write are not, because the recorder never logs in, so no
  recording can hold a credential; both have the shape of the recorded 403 and of the 401
  challenges recorded for reads.
- **`Server: calibre 9.19.0`** is on every 200 answer, and missing from Calibre's plain 401, 403 and
  413 answers.

### 5. Write access probe

2026-12-01, Calibre 9.19.0, for [#223](https://github.com/caelum29/calibre-mcp-next/issues/223),
recorded the same way (`pnpm record:fixtures`, on disposable copies of the Test library).
`POST /cdb/cmd/set_metadata/999?library_id=test-library` with no body answers:

- with local writes allowed (`--enable-local-write`): **404** `text/plain`
  `The module set_metadata is not available in version: 999.Make sure the version of calibre used for the server and calibredb match`
  (no space after the first period, as Calibre writes it);
- with local writes refused (`--disable-local-write`): **403** `Anonymous users are not allowed to
  make changes`, the refusal of every other write.

Calibre checks write access before it reads the module version, so the probe never runs
`set_metadata` and changes nothing. One request, two answers: the two recordings are tagged by the
server they were made on (`local-write--…`, `read-only--…`), and the replay server answers with the
one its `writeServer` option names. `calibre_status` reports the verdict as Write access.

### 6. Category item changes (`items`)

2026-12-02, Calibre 9.19.0, for [#240](https://github.com/caelum29/calibre-mcp-next/issues/240),
recorded the same way. `POST /cdb/cmd/items/0?library_id=test-library` with
`[action, field, [item], new_name, search]` answers 200 `{"result": [true, <Books changed>]}`, or
`{"result": [false, <message>]}` when it refuses (`No item named No such tag found in the field tags`).

- Every changed Book gets a new `last_modified`; a Book the change did not reach keeps its own.
- **A change of case ignores the search**: `Mathematics` to `mathematics` with the search `id:12`
  counts 1 Book, and Book 13 has `mathematics` (and a new `last_modified`) too.
- **A merge keeps the existing item's spelling**: `Romance` to `history` with no search gives Book 8
  the tag `History`, as Book 4 has it.
- Without local writes it is the anonymous 403 of every other write.

Not recorded: the 404 of a Calibre below 9.18 (`No module named: items`) and an exception inside the
command (`{"err", "tb"}`). Their tests use replies hand-made from `srv/cdb.py` (v9.19.0).

### 7. Authors renamed with `items`

2026-12-03, Calibre 9.19.0, macOS (case-insensitive APFS), for
[#360](https://github.com/caelum29/calibre-mcp-next/issues/360), which
[#276](https://github.com/caelum29/calibre-mcp-next/issues/276) builds on. The recordings are
`AUTHOR_TARGETS` in `test/fakes/record-targets/writes.ts`, checked by `test/fakes/write-recordings.test.ts`.
Folders, files and each author's own sort (Manage authors) are not in an HTTP answer: they were read
from disk and from `metadata.db`, before and after, while the same requests ran on another disposable
copy. A second copy had a hand-set own sort and link on some authors ("hand-set" below).
The last two rows are a merge with a search that leaves Book 13 with the merged author, recorded on
2026-12-05 on Calibre 9.20.0 (the version then installed) for
[#370](https://github.com/caelum29/calibre-mcp-next/issues/370). Before each, set-fields gave Book 13
`[Mine Çetinkaya-Rundel, Johanna Hardin, Julie Sussman]` and Book 14 the authors named in the row.

| Request (`rename authors`)                                                                                     | Book       | Authors after                                                  | `author_sort` before → after                                                                       | Folder                                                         |
| -------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `Александр Пушкин` → `Alexander Pushkin` (first author)                                                        | 5          | Alexander Pushkin                                              | `Pushkin, Aleksandr Sergeevich` → `Pushkin, Alexander`                                             | `Alieksandr Pushkin/…` → `Alexander Pushkin/…`                 |
| `James Madison` → `J. Madison` (third author)                                                                  | 4          | Alexander Hamilton, John Jay, J. Madison                       | `Hamilton, Alexander` → `Hamilton, Alexander & Jay, John & Madison, J.`                            | unchanged (`Alexander Hamilton/…`)                             |
| `Julie Sussman` → `Harold Abelson` (merge, Book 14 carries both)                                               | 14         | Gerald Jay Sussman, Harold Abelson                             | `Abelson, Harold & Sussman, Gerald Jay & Sussman, Julie` → `Sussman, Gerald Jay & Abelson, Harold` | `Harold Abelson/…` → `Gerald Jay Sussman/…`                    |
| `Arthur Conan Doyle` → `arthur conan doyle`, search `id:3` (case)                                              | 3 and 10   | arthur conan doyle                                             | `Doyle, Arthur Conan` → `doyle, arthur conan`                                                      | `Arthur Conan Doyle/…` → `arthur conan doyle/…` for both Books |
| `arthur conan doyle` → `A. C. Doyle`, search `id:10` (split)                                                   | 10, not 3  | 10: A. C. Doyle; 3 keeps the old author and folder             | `doyle, arthur conan` → `Doyle, A. C.`                                                             | 10: `arthur conan doyle/…` → `A. C. Doyle/…`; 3 does not move  |
| `Julie Sussman` → `Harold Abelson`, search `id:14` (merge, split), Book 14 `[Abelson, Sussman G., Sussman J.]` | 14, not 13 | 14: Harold Abelson, Gerald Jay Sussman; 13 keeps Julie Sussman | `Abelson, Harold & Sussman, Gerald Jay & Sussman, Julie` → `Abelson, Harold & Sussman, Gerald Jay` | unchanged (`Harold Abelson/…`)                                 |
| the same, search `authors:"=Gerald Jay Sussman"`, Book 14 `[Sussman J., Sussman G., Abelson]`                  | 14, not 13 | 14: Harold Abelson, Gerald Jay Sussman; 13 keeps Julie Sussman | `Sussman, Julie & Sussman, Gerald Jay & Abelson, Harold` → `Abelson, Harold & Sussman, Gerald Jay` | `Julie Sussman/…` → `Harold Abelson/…`                         |

Format files before → after, and the author's own sort on the hand-set copy:

| Book                           | Format file                                                                     | Own sort                                                               |
| ------------------------------ | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 5                              | `… - Alieksandr Pushkin.epub` → `… - Alexander Pushkin.epub`                    | `PUSHKIN own sort` → `Pushkin, Alexander`                              |
| 4                              | unchanged (`… - Alexander Hamilton.epub`)                                       | `MADISON own sort` → `Madison, J.`                                     |
| 14                             | `… - Harold Abelson.pdf` → `… - Gerald Jay Sussman.pdf`                         | Abelson keeps `ABELSON own sort`; Julie Sussman is gone                |
| 3, 10 (case)                   | `… - Arthur Conan Doyle.epub` / `.pdf` → `… - arthur conan doyle.epub` / `.pdf` | `DOYLE own sort` kept                                                  |
| 10 (split)                     | `… - arthur conan doyle.pdf` → `… - A. C. Doyle.pdf`; Book 3's file stays       | the old author keeps `DOYLE own sort`; the new one gets `Doyle, A. C.` |
| 14 (split merge, target first) | unchanged (`… - Harold Abelson.pdf`); Book 13's file stays                      | not read                                                               |
| 14 (split merge, merged first) | `… - Julie Sussman.pdf` → `… - Harold Abelson.pdf`; Book 13's file stays        | not read                                                               |

- **Split counts**: two Books carried the author, the search found one: 1 Book changed, 1 other Book kept it.
- **The count can be too low.** Each of the five answers `[true, 1]`, the change of case too, though it
  changed Books 3 and 10. Without a search the same change of case answers `[true, 2]` (not recorded).
- **Every changed Book gets a new `last_modified`**; the Books read beside it keep theirs.
- **A hand-set `author_sort` is lost** on each Book whose authors change, also when the renamed author is
  not the first (Book 4). Books 4 and 5 hold an `author_sort` Calibre does not compute from their
  authors, so they stand for hand-set ones. The new value uses each other author's own sort (after the
  merge of the hand-set copy, Book 14 is `Sussman, Gerald Jay & ABELSON own sort`).
- **Folder and files**: a Book moves only when its first author changes. The whole folder moves, cover and
  `metadata.opf` with it, the Format files take the new author's name, and the emptied author folder is
  gone. A merge can move a Book that keeps its other authors, as Book 14 shows.
- **Author order in a merge**: the target author takes the place of the merged one, and its old place is
  dropped: `[Abelson, Sussman G., Sussman J.]` with `Sussman J.` into `Abelson` is `[Sussman G., Abelson]`.
- **Author order in a merge with a search that leaves other Books** (recorded on Calibre 9.20.0, #370):
  Calibre writes each found Book through `set_field`, which puts the target in the merged author's place
  and keeps the first of the two: the target ends at **the earlier of its two places**, and the later one is
  dropped. `[Abelson, Sussman G., Sussman J.]` is `[Abelson, Sussman G.]` (first author kept, no move), where
  a merge without a search gives `[Sussman G., Abelson]`; `[Sussman J., Sussman G., Abelson]` is
  `[Abelson, Sussman G.]` either way, and the Book moves. Calibre answers `[true, 1]`, the Book left out
  keeps the merged author, and only the found Book gets a new `last_modified`.
- **The author's own sort and link** (hand-set copy): a rename to a new name resets the own sort to the
  computed one (`PUSHKIN own sort` → `Pushkin, Alexander`) and **keeps the link**. A merge keeps the
  target's sort and link and drops the merged author's link. A change of case without a search resets the
  own sort (`DOYLE own sort` → `doyle, arthur conan`), but **with a search it keeps it**, while the Books'
  `author_sort` is computed from the new name (`doyle, arthur conan`), so the two then differ.
- **A search that finds every carrier is a plain rename** (Books 3 and 10, `id:3 or id:10`: `[true, 2]`,
  own sort reset), and one that finds some carriers merges only those into an existing author (Book 10
  into `Jane Austen`). Neither is recorded; the merge of a found Book that carries both names is (above).
- **`&` in the new name splits it** (not recorded): `John Jay` → `John Jay & Someone` gives Book 4
  `[Alexander Hamilton, John Jay, James Madison, Someone]`, the new author last.
- **A Book open in the Calibre viewer does not stop the rename** (macOS, not recorded; Book 8 on a
  disposable copy, `Jane Austen` → `J. Austen`, opened with `ebook-viewer <path>`): `items` answered
  `[true, 1]` and the folder moved. The viewer process held no file of the Library open and kept running.
  Pages still turned in the open window, and a highlight made there 43 s after the rename was saved to the
  Library, on Book 8. Opening the old path again fails with `Book does not exist: Cannot open … as it no
  longer exists`. A Book opened from the Calibre GUI was not tried.

### 8. A Book merge's file steps: Formats, Data files, a missing cover

2026-12-18, Calibre 9.20.0 (`Server: calibre 9.20.0`), macOS, for
[#489](https://github.com/caelum29/calibre-mcp-next/issues/489), which
[#493](https://github.com/caelum29/calibre-mcp-next/issues/493) (`calibre_merge_books`,
[ADR-0043](../adr/0043-book-merge-rebuilds-calibres-gui-merge-from-content-server-steps.md)) builds on.
Live calls went to `pnpm test-library:serve` and to two more `calibre-server`s through the same wrapper, one
with `--disable-local-write`, one with `--max-request-body-size 1`, each on its own disposable copy; disk and
`.caltrash` were read on the copy after. The recordings are `BOOK_FILE_WRITE_TARGETS` and
`DATA_FILE_READ_TARGETS` in `test/fakes/record-targets/book-file-writes.ts`, checked by
`test/fakes/book-file-write-recordings.test.ts`. Calibre's source was read at `v9.20.0` (`srv/cdb.py`,
`srv/content.py`, `db/cli/cmd_add_format.py`, `db/cli/cmd_data_files.py`, `db/backend.py`) to know what to call.

**Formats: `/cdb/set-fields` with `added_formats`, chosen.**

- Request: `{"changes": {"added_formats": [{"ext": "pdf", "data_url": "data:…;base64,…"}]}, "loaded_book_ids": [id]}`.
  Calibre reads only the part of `data_url` after the comma, upper-cases `ext` as the Format, and refuses a
  recipe Format (403).
- Answer: 200 `{"<id>": <the Book as stored>}`, with `formats` and `format_sizes`, the size Calibre stored. The
  stored size can differ from the file's: the 5553-byte probe EPUB was stored as 5583 bytes, on Book 3 and on
  Book 10. `last_modified` moves.
- **A Format the Book already has is replaced, silently**: Book 12's PDF (2,899,776 bytes) sent to Book 21
  answered 200 and Book 21's PDF went from 2,401,424 to 2,899,776 bytes. The old file is **not** in
  `.caltrash` (its `f` folder stayed empty). set-fields never refuses, so a merge sends only the Formats the
  Target Book lacks, which ADR-0043's "the Target Book's copy wins" needs anyway.
- **56 MB**: Book 13's PDF (56,247,252 bytes, a 74,996,445-byte JSON body) added to Book 9 in 0.56 s on
  loopback; Book 9 then held `EPUB, PDF` with the PDF at 56,247,252.
- **Size limit**: `--max-request-body-size` counts the JSON body, so a file of more than about 3/4 of the
  limit is refused: about 375 MB under the 500 MB default. With a 1 MB limit (1,048,576 bytes), 10 sends of a
  600,000-byte file (800,119-byte body) were all 200; 10 of 900,000 bytes (1,200,119) gave 9 × 413 and 1 ×
  EPIPE; 10 of 5,000,000 bytes gave 4 × 413, 3 × EPIPE, 3 × ECONNRESET. The 413 is #31's: `text/plain`,
  `Connection: close`, `The entity sent with the request exceeds the maximum allowed bytes (<bytes>).` A
  dropped connection (EPIPE is new beside #31's ECONNRESET) is a `write_unconfirmed`, as for `add-book`.
- `/cdb/cmd/add_format/0`, not chosen: its file argument is `[name, bytes]`, and JSON has no bytes. Over JSON
  Calibre answers 200 `{"err": "a bytes-like object is required, not 'str'"}`; only msgpack carries it, which
  this server does not speak. Its `replace: false` would refuse a Format the Book has, but the merge never
  sends one.

**Data files: the typed routes, chosen.**

- **List**: `/interface-data/book-metadata` (port `dataFiles`, #183), as before. `/cdb/cmd/data_files/0`
  `["list", 12]` answers too: `{"result": [true, [{"name": "errata.txt", "size": 111, "mtime": …}]]}`.
- **Read**: `GET /data-files/get/<id>/<relpath>/<library>`, `relpath` being `data/<name>` **percent-encoded
  as one segment** (`data%2Ferrata.txt`): 200 with the bytes, `Content-Disposition: attachment`, an `ETag`.
  With a raw slash it is an empty 404. A name the Book lacks: 404 `No data file data/nope.txt in book 12 in
  library test-library`; a Book that does not exist: 404 `No book with id: 99 in library: test-library`. It
  needs **no write access** (200 on the read-only server). `/cdb/cmd/data_files` `get` answered the text of a
  text file over JSON; a binary file was not tried.
- **Add**: `POST /data-files/upload/<id>/<library>` with `[{"name": "errata.txt", "data_url": "…"}]`, the file
  base64 in JSON as for Formats. Answer 200 `{"error": "", "data_files": {"data/errata.txt": {"size", "mtime_ns"}}}`,
  every Data file of the Book after the upload. **A name the Book already has is overwritten, silently**:
  Book 12's `errata.txt` went from 111 to 39 bytes, `error` empty, and nothing reached `.caltrash`. **A name
  with a folder goes into that folder**: `merge conflict/errata.txt` was stored as
  `data/merge conflict/errata.txt` beside `data/errata.txt`, which is where the GUI's merge puts a Data file
  whose name the Target Book has (`merge conflict`, `merge conflict 1`, …), so a merge picks that name itself.
  `../escape.txt` answered 200, `error` empty, and stored nothing. A Book that does not exist: 404 with the
  text. Adding a Data file **does not move** the Book's `last_modified`. `/cdb/cmd/data_files` `add` over JSON
  answers `[false, "Invalid arguments for: add"]`: it needs msgpack bytes, as `add_format` does.
- **Versions** (from Calibre's Changelog, not tried): the typed routes came with "Manage data files" in the
  Content Server in 7.23.0; 9.13.0 fixed "an error when uploading a data file to a book with no existing data
  files", so an upload to such a Book can fail on 7.23 to 9.12 (unconfirmed how). `/cdb/cmd/data_files` came
  in 9.18.0. A Calibre without a route is expected to answer an empty 404, as 9.20 answers an unknown route
  (unconfirmed: no Calibre older than 7.23 was tried), which the adapter reads as `calibre_too_old` with the
  9.18 this server already asks for Data files (`DATA_FILES_SINCE`, #183), not the 7.23 the routes came in: one
  version for every Data file step, and 7.23 to 9.12 have the upload bug above.

**Cover: a Field change of `/cdb/set-fields`, never `/cdb/set-cover`.**

- `{"changes": {"cover": "data:image/jpeg;base64,…"}}` sets a cover on a Book without one: Book 3's cover
  (124,094 bytes, from `/get/cover/3`) on Book 9, after which `id:9 and cover:false` finds nothing and
  `id:9 and cover:true` finds Book 9; `last_modified` moves. Calibre takes only JPEG or PNG: anything else is
  400 `Cover data must be either JPEG or PNG`.
- **An existing cover is replaced and not trashed**: Book 4's `cover.jpg` went from 103,769 to 124,094 bytes,
  and `.caltrash` stayed empty. Both routes end in the same `set_cover`, so set-fields is no safer than
  `/cdb/set-cover` (old #599); it is safe for a merge only because the merge sets a cover on a Target Book
  that has none, checked with `cover:false` and bound to `last_modified` by its Preview. Setting a cover
  moves `last_modified`, so a cover added between the Preview and the merge fails the Confirmation.
- In one set-fields write Calibre stores the cover first, then the Formats, then each Field in the order sent
  (read in `srv/cdb.py` at `v9.18.0` and `v9.21.0`). So when a write of Fields and a cover got no answer, a read
  that shows every Field shows that the cover was stored too: one read settles the step
  ([#494](https://github.com/caelum29/calibre-mcp-next/issues/494)).
- A merge needs the Source Book's full cover bytes; the port reads only a thumbnail (`coverThumbnail`).
  `/get/cover/<id>` gives the stored file (124,094 bytes for Book 3, the size of its `cover.jpg`), and a
  generated image for a Book without one (#177). The port's `cover` reads it for the merge (#493).

**Access**: every write above needs write access and nothing more: without `--enable-local-write` each is the
anonymous 403 `Anonymous users are not allowed to make changes` (recorded for set-fields with a Format, with a
cover, and for `/data-files/upload`), the same check as `calibre_update_book` and `calibre_remove_books`.
`/data-files/get` is a GET and needs none. Not tried: a logged-in user (digest), whose 403 has the same shape
(section 4).

### 9. A Book merge's Field rules: what Calibre's own merge does, and a published date through `set-fields`

2026-12-26, Calibre 9.21.0, macOS, for [#493](https://github.com/caelum29/calibre-mcp-next/issues/493)
([ADR-0043](../adr/0043-book-merge-rebuilds-calibres-gui-merge-from-content-server-steps.md)). The first list is the
behaviour of the desktop app's merge, called through `calibre-debug` on throwaway libraries of two to four Books;
its source was not read. The second is `/cdb/set-fields` on a copy of the Test library.

**The desktop app's merge** (rules in `src/domain/write/merge-rules.ts`):

- Title, authors, publisher, rating, series with its index and published date are filled from the first Source Book
  that has one, only when the Target Book's is empty. `Unknown` counts as empty for the authors and for the
  **title** too. Authors that start with `Unknown` and name a second person count as empty as well; ours do not, so
  no real author is dropped.
- Tags are a union that ignores case (`b, a` with `A, c` and `d, C` gives `b, a, c, d`).
- Comments are joined with a blank line; one equal to the Target Book's is skipped. Two Source Books with the same
  Comments give the text **twice**; ours gives it once, as the Old server did, and adds no text the Target Book's
  Comments already hold as a whole paragraph block, so a merge that stopped before the trash can be run again.
- Identifiers are a union: the Target Book's value wins, then the **first** Source Book's. The Old server took the last.
- Languages stay as they are, also when the Target Book has none.

**A published date through `set-fields`** (the desktop app's merge copies it exactly; this route cannot):

- Calibre moves a value whose UTC date is the 1st of a month one day on, and one on a month's last day one day back
  (31 December excepted), whether it comes as a day or as a timestamp: `2020-05-01` is stored as
  `2020-05-02T00:00:00+00:00`, and `2020-04-30T21:00:00+00:00`, a 1 May midnight in Kyiv, as
  `2020-04-29T21:00:00+00:00`.
- So a merge sends the **calendar day**, not the stored timestamp: 1 May then comes back as 2 May, never as April. The
  same shift is known for `calibre_update_book` (#423, #431).
- **A Field write that is cut off keeps the Fields before the cut** (2026-12-26, Calibre 9.21.0, for
  [#494](https://github.com/caelum29/calibre-mcp-next/issues/494)): `{"publisher": "First", "nosuch": 1, "rating": 2}`
  answered 500, and Book 10 had the new publisher and its old rating.
- **A series index may be sent before its series**: `{"series_index": 4}` on a Book in no series stores 4, which
  `/ajax/book` then shows as null; `{"series_index": 4, "series": "Austen"}` gives Austen 4. A merge sends the index
  first: a write cut off after `series` alone would leave Austen 1, which a re-run could not tell from the Target
  Book's own.

### 10. A Book merge's custom columns and Data file names

2026-12-27, Calibre 9.21.0, macOS, for [#495](https://github.com/caelum29/calibre-mcp-next/issues/495), on a
disposable copy of the Test library with four more columns: `#genre` (several values), `#people` (several names),
`#md` and `#longt` (long text, `interpret_as` `markdown` and `long-text`). Not recorded. Each value went through
`/cdb/set-fields` and was read back with `/ajax/books`; every answer was a 200.

- **Series-like**: `Maths [2.5]` is stored as `Maths` with the number 2.5, `Vol [3] [4]` as `Vol [3]` with 4. A name
  without a number keeps the number the Book had, so a merge always sends it.
- **Date**: a stored instant is kept to the second (`2026-05-31T21:00:00+00:00`), with no shift of the 1st or a month's
  last day as `pubdate` has. So a merge sends the instant, not the day.
- **Yes/No, numbers, rating, text**: stored as sent, `false` and `0` too; a rating in half stars (9 is 4½).
- **Fixed set**: a value the column does not allow is answered 200 and **not stored**: `#status` kept `done`. A merge
  looks for it in the answer, so the Source Book that has such a value never goes to the trash.
- **Several values**: a list is stored in the order sent. `A, c` in `#genre` comes back as `A; c`, and `Bo & Co` in
  `#people` as `Bo ; Co`, so no stored value holds its column's separator.
- **Long text**: stored with its ends stripped. A `markdown` column reads back from `/ajax/books` as the Markdown sent,
  so a merge can join one, though the set-fields answer renders it ([#517](https://github.com/caelum29/calibre-mcp-next/issues/517)).
- **Data file names**: `Errata.txt` sent to a Book with `errata.txt` **overwrote it**, answered 200 and kept the old
  spelling: the macOS file system ignores case. An empty file, `.hidden`, `what? 50%: *x*|.txt` and
  `merge conflict/code/a b.txt` were stored under their names. A name stored with a decomposed accent is a 404 when read
  with a composed one, so a merge reads each file by the name Calibre lists.
- **The Confirmation**: adding a Data file does not move `last_modified` (section 8), so a merge's Confirmation binds each
  Book's list of names and sizes beside it.

### 11. `author_sort` through `set-fields`

2026-12-27, Calibre 9.21.0 (`Server: calibre 9.21.0`), macOS (case-insensitive APFS), for
[#634](https://github.com/caelum29/calibre-mcp-next/issues/634), which
[#524](https://github.com/caelum29/calibre-mcp-next/issues/524) builds on. The recordings are
`AUTHOR_SORT_TARGETS` in `test/fakes/record-targets/writes.ts`, checked by `test/fakes/write-recordings.test.ts`,
on a server of their own, so they start from the Test library's authors and sorts. Each write was read back with
`/ajax/book`. Folders, files and each author's own sort were also read from disk and `metadata.db` of another
disposable copy, which the rows marked "not recorded" ran on too.

Book 3 is `[Arthur Conan Doyle]` with the computed sort `Doyle, Arthur Conan`. Book 4 is
`[Alexander Hamilton, John Jay, James Madison]` with the hand-set sort `Hamilton, Alexander`. `H, J, M` below are
those three; "computed" is `Hamilton, Alexander & Jay, John & Madison, James`, or the same names in the new order.
Every row not marked otherwise answered 200.

| Request (`changes`, keys in this order)                  | Book | Stored `author_sort`                   | `author_sort` in the answer | `last_modified` |
| -------------------------------------------------------- | ---- | -------------------------------------- | --------------------------- | --------------- |
| `{author_sort: "Probe, Sort"}`, computed sort            | 3    | `Probe, Sort`                          | the stored value            | moves           |
| `{author_sort: "Probe, Sort"}`, hand-set sort            | 4    | `Probe, Sort`                          | the stored value            | moves           |
| the stored value again (not recorded)                    | 4    | unchanged                              | the stored value            | **kept**        |
| `{authors: [H, J], author_sort: "Sent after authors"}`   | 4    | `Sent after authors`                   | the stored value            | moves           |
| `{author_sort: "Sent before authors", authors: [H,J,M]}` | 4    | computed: **the value sent is lost**   | the stored value            | moves           |
| `{authors: [H,J,M]}`, unchanged, hand-set sort           | 4    | `Hamilton, Alexander` (kept)           | the stored value            | **kept**        |
| `{authors: [J, H, M]}`, hand-set sort                    | 4    | computed: **the hand-set one is lost** | the stored value            | moves           |
| `{authors: ["alexander hamilton", J, M]}` (not recorded) | 4    | `Hamilton, Alexander` (kept)           | the stored value            | moves           |
| `{author_sort: ""}`                                      | 4    | `""`                                   | **no `author_sort` key**    | moves           |
| `{tags: ["sort-probe"]}` after that                      | 4    | `""` (not computed again)              | no `author_sort` key        | moves           |
| `{author_sort: null}` (not recorded)                     | 4    | `""`                                   | no `author_sort` key        | moves           |
| `{author_sort: "   "}`                                   | 4    | `""`                                   | no `author_sort` key        | moves           |
| `{authors: [H, J], author_sort: ""}` (not recorded)      | 4    | `""`                                   | no `author_sort` key        | moves           |
| `{author_sort: "Jay, John & Hamilton, Alexander &Co"}`   | 4    | as sent                                | the stored value            | moves           |
| `{author_sort: "Line one\nLine two"}`                    | 4    | `Line one Line two`                    | the stored value            | moves           |
| `{author_sort: "a\tb\r\nc"}` (not recorded)              | 4    | `a b c`                                | the stored value            | moves           |
| `{author_sort: "  Spaced,   Out  "}`                     | 4    | `Spaced, Out`                          | the stored value            | moves           |
| 400 characters (2,000 and 100,000: not recorded)         | 4    | whole                                  | the stored value            | moves           |
| `{author_sort: 7}`, or a list (not recorded)             | 4    | unchanged                              | **500**, empty body         | kept            |

- **Both in one call are stored only in one order.** Calibre writes the Fields in the order sent (section 8), and a
  change of authors (more than case alone) computes `author_sort` again, so it must come **after** `authors`. With unchanged authors either
  order stores the value sent (not recorded). A recording's name hashes the
  body with its keys sorted, so the replay server answers both orders alike: a test of the order has to look at the
  body sent.
- **Only a change of authors beyond case computes the sort again.** The same list is no write at all. A change of case
  alone keeps the hand-set sort but renames the folder, unlike the `items` rename of section 7, which computes it from the new name.
- **An empty value clears, it does not compute again**, and the set-fields answer then leaves `author_sort` out, while
  `/ajax/book` reads it as `""`. A reader of the answer must take the absent key as empty.
- **Value rules Calibre applies**: a run of whitespace, newlines and tabs included, is one space, the ends are trimmed,
  `&` is an ordinary character, and no length limit was found up to 100,000 characters.
- **An `author_sort` write moves no folder and no Format file** (the Format paths of `/ajax/book` stay), and leaves each
  author's own sort as it was.
