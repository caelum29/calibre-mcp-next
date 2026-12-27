# Metadata lookup: Calibre's `/metadata-download`

Status: research note, 2026-12-08, for [#457](https://github.com/caelum29/calibre-mcp-next/issues/457)
([ADR-0041](../adr/0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md)). Live probe
on Calibre **9.20.0** (`Server: calibre 9.20.0`), macOS, against a standalone `calibre-server` on a
disposable copy of the [Test library](../test-library.md), on loopback, started with
`--enable-local-write` (and `--disable-local-write` for the refusal). Source read at
[`v9.20.0`](https://github.com/kovidgoyal/calibre/blob/v9.20.0/src/calibre/srv/metadata_download.py)
(`src/calibre/srv/metadata_download.py`). A claim marked _(source)_ was read there and not seen live; one
marked _(unconfirmed)_ is neither. The recordings are `LOOKUP_TARGETS` in `test/fakes/record-targets/metadata-lookup.ts`.

## The routes

All take `POST` and need write access (`needs_db_write=True`), though none writes to the Library.

| Route                                                  | Body                                               | Answers                                                |
| ------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------ |
| `/metadata-download/start/<book id>/<library>`         | JSON `{title?, authors?, identifiers?, comments?}` | `{"job_id": 0}`                                        |
| `/metadata-download/status/<job id>/<library>`         | none                                               | `{"running": true}`, then the results once             |
| `/metadata-download/status/<job id>/<library>?abort=1` | none                                               | `{"running": false, "ok": false, "was_aborted": true}` |
| `/metadata-download/start-covers/…`, `/cover/…`        | covers: out of scope for #457                      |                                                        |

1. **A lookup is a job for one Book.** The start route needs a book id the Library has: `start/99`
   answers 404 `No book with id: 99 in library: test-library` (text/plain). The Book is only checked for
   existence and permission; what is looked up is the body's `title`, `authors` and `identifiers`, "those
   in the editor, as they may not have been saved yet". A body without any of the three is 400 `At least
   one of title, authors or identifiers is needed to download metadata or covers`; a body that is not a
   JSON object is 400 `The request must be a JSON object`. `comments` only feeds `merged_comments`.
2. **Job ids count from 0 per server process**, shared with cover downloads and conversions _(source:
   `ctx.start_job`)_. The six probe lookups were jobs 0 to 5 of the probe server, and the recorder's
   server numbers its lookups 0 to 3 in `LOOKUP_TARGETS` order.
3. **Status is polled.** While the sources run, status answers `{"running": true}`. Calibre's own
   browser client polls; a job nobody asks about for 300 s is aborted (`ABANDONED_AFTER`) _(source)_.
4. **Results are given once.** The answer that ends a lookup is
   `{"running": false, "ok": true, "was_aborted": false, "results": […], "ignore_fields": […], "log": "…"}`;
   asking again is 404 `No metadata download with id: <job id>` (seen live for job 0 and recorded for
   job 3 after its abort).
5. **Abort**: `?abort=1` on the status route ends a running job at once:
   `{"running": false, "ok": false, "was_aborted": true}` (recorded). After it, status is 404.
6. **A failed job** (an exception in the worker) answers `{"running": false, "ok": false,
   "was_aborted": false, "traceback": "…"}` _(source; not seen live)_.
7. **Status is POST only**: a GET is 405 with an empty body.

## Results

`results` is a list of the Books Calibre's `identify()` merged across its sources, **best match first**
(Calibre's relevance order). Each holds only the Fields some source gave _(source:
`serialize_result`)_:

| Key                      | What it is                                                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `title`                  | string                                                                                                                       |
| `authors`                | list of strings (a source that knows none gives `["Unknown Author"]`, seen for SICP's 2nd hit)                               |
| `publisher`              | string                                                                                                                       |
| `pubdate`                | `YYYY-MM-DD`: the day only                                                                                                   |
| `series`, `series_index` | string and float (1.0 when the source gave none) _(source; no recorded result has one)_                                      |
| `rating`                 | 0 to 10, a source's 0–5 doubled and truncated: `10` is five stars, `8` four                                                  |
| `tags`                   | list of strings                                                                                                              |
| `identifiers`            | `{type: value}`, often a source's own id (`google`, `amazon`) next to `isbn`                                                 |
| `languages`              | language **names** in the server's interface language (`English`), not the codes a Book holds                                |
| `comments`               | HTML (plain text from a source is converted)                                                                                 |
| `merged_comments`        | the Book's current comments merged with the new ones, only when the body sent `comments` and the owner set "append comments" |

**No result names its source.** Which source gave what is only in `log`, the sources' own log
(`Using plugins: Goodreads More Tags, Google, Amazon.com, Edelweiss`, then each one's queries and
timings). The recorder leaves `log` out (it quotes search pages in the recording machine's language)
and shortens each `comments` to 200 characters.

`ignore_fields` lists the Fields the Library's owner told Calibre never to take from downloaded metadata
(`["tags"]` on the recording Mac); per-identifier entries (`identifier:isbn`) are left out _(source)_.

### What the recorded lookups found

| Lookup (Book)                                  | Results | First result                                                                 |
| ---------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
| ISBN `9780262510875` alone (14, SICP)          | 2       | the right Book: MIT Press, 1996-07-25, rating 10, `google`, `isbn`, `amazon` |
| title + author, `Discrete Mathematics: …` (12) | 4       | the right Book, ISBN `9781792901690`; then a different Book and two editions |
| title + author no source knows (9)             | 0       | `results: []`, still `ok: true`                                              |

**No result is an answer**, not a failure: `ok: true` with an empty list.

## Timing

| Lookup                                      | Took | Slowest source                   |
| ------------------------------------------- | ---- | -------------------------------- |
| ISBN alone, alone on the server             | 29 s | Amazon.com 28.2 s (Google 2.8 s) |
| title + author, three lookups at once       | 53 s | Amazon.com 56 s                  |
| nothing found, three at once                | 23 s | Amazon.com 26 s                  |
| Sherlock Holmes (18 results), three at once | 55 s | Amazon.com 58.6 s                |

Calibre passes `timeout: 30` to `identify()`, yet one source ran past it; `identify` waits for the
slowest source. Tens of seconds is normal, and close to the 60 s default tool timeout of MCP clients.
The adapter polls every second and aborts a lookup still running after 50 s (`timeout`).

The Amazon source of Calibre 9.21 fetches through a browser of its own (`uses_camoufox_worker`, _(source)_), and
allows it 120 s (`browser_timeout`), so a lookup with that source on can run past the adapter's 50 s: on
2026-12-27, of four lookups on the Test library run in pairs, two took 16 and 19 s, one 43 s and one timed out (#461).

## A lookup can download a browser

Calibre keeps that browser (Camoucat, over 1 GB unpacked) in `~/Library/Application Support/calibre-dbin` on macOS and downloads
or updates it when a source first needs it. Its GUI asks first; a Content Server does not: on 2026-12-27 the
lookups of #461, sent to a standalone `calibre-server` 9.21, installed version 159.0-beta.48 there with no question.
While it downloads, the source falls back to a search engine _(source: `INSTALL_WAIT`, `identify`)_. Turning
the Amazon and Google Images sources off in Calibre avoids it _(unconfirmed)_.

## Limits and failures

- **Write access is needed**: without it, start and status answer 403 `Anonymous users are not allowed
  to make changes` (recorded on the read-only server). With users enabled, a logged-in user who is not
  read-only passes; a user with per-library restrictions is refused 403 `Cannot download metadata with a
  user who has per library restrictions` _(source)_. Only the user that started a job may read it.
- **Three lookups at once per user** (`MAX_DOWNLOADS_PER_USER`), anonymous local clients sharing one
  limit: a fourth start is 429 `Too many downloads of metadata or covers are in progress, wait for them
  to finish` (recorded).
- **A source failure is not a job failure.** When one source finds nothing or fails (Google's web
  search fallback "Failed to find any results"), the job still ends `ok: true` with the other sources'
  results; the failure is only in `log`. A source that raises is caught by `identify()` _(source;
  unconfirmed live: no source raised during the probe)_.
- **Older Calibre**: Calibre 9.18 and older have no `/metadata-download` route. The router answers an
  unknown route 404 with an empty body (seen live on 9.20 for `/metadata-download-nosuch/…` and
  `/metadata-download/nosuch/…`); a missing Book or Library is a 404 with text. That a 9.18 server
  answers `start` the same way is _(unconfirmed)_: no older Calibre was run.
- **A Library it does not serve**: 404 `Library 'no-such-lib' not found`.
- **Starting a lookup also updates the metadata source plugins** (`update_sources()`, at most once in a
  while: `Metadata sources cache was recently updated not updating again`), in Calibre's config
  directory, not the Library.

## Nothing is written to the Library

The probe copy's `metadata.db` after six lookups (one aborted) and the refused starts (400, 403, 404, 429) differed from the Test library's only in `preferences.last_expired_trash_at`, which Calibre writes
whenever it opens a Library. No Book, Field or cover changed.
