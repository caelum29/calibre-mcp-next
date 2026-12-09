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
