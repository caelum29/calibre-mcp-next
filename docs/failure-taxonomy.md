# Failure taxonomy: the Old server's Semantic search and Index bugs

Why the Old server's bugs in Semantic search, the Index, chunking and the retrieval eval happened, and the one check per
class that keeps each class out of the Semantic slice. Input for that slice's spec
([#27](https://github.com/caelum29/calibre-mcp-next/issues/27), map
[#840](https://github.com/caelum29/calibre-mcp-next/issues/840)).

## Method

- **Date and source:** 2026-12-27, `caelum29/calibre-mcp` at `dfe9a8e5`. This server is read at `da08959e`.
- **Scope:** issues labelled `bug`, open and closed (93 on that date), whose first point of failure is in Semantic search,
  the Index (build, refresh, prune, status), chunking or the retrieval eval: 26 issues. Two items of the "killed earlier
  attempts" list in the Old server's `CLAUDE.md` belong here too.
- **Steps:** find the first point of failure of each issue, write one line on it, group the lines by cause, and give each
  class one check or "none". The work is time-boxed: it starts from the verdicts of
  [#847](https://github.com/caelum29/calibre-mcp-next/issues/847), and issue bodies were read to settle a class. The Old
  server's fixes were not run.
- **Notation:** a number in code font (`#196`) is an issue of the Old server, left unlinked on purpose:
  `https://github.com/caelum29/calibre-mcp/issues/<number>`. A linked number is an issue of this repository.
- **Status of the proposals:** Artem accepted P1 to P8 and E1 to E4 on 2026-12-27, in the pull request that added this file
  ([#944](https://github.com/caelum29/calibre-mcp-next/pull/944)). P9 and P10 came from a
  later check of this file against #27; he accepted them on 2026-12-27, in
  [#947](https://github.com/caelum29/calibre-mcp-next/pull/947).

## Classes

"Covered" means that a decision, a ticket or a test already answers the class. Most of the Semantic slice is not written,
so a decision here is a promise the spec has to turn into a test.

| Class                                                        | Issues | Examples               | Check that covers it                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | -----: | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **C1** Two processes write one Index                         |      1 | `#196`                 | [#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q3: a writer's claim with a heartbeat, `index_busy` for the second writer; [ADR-0011](adr/0011-full-index-build-runs-from-the-cli.md)                                                                                                                                                                       |
| **C2** A partial write of a Book is read later as finished   |      1 | `#197`                 | [#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q20 and Q21: one transaction per Book, no keyword-only mode; [#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q1: a Book is stale by its Format stamp, Text rules version or Text fingerprint                                                                                                |
| **C3** A build outlives the client's timeout                 |      2 | `#245`, `#284`         | [#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q6 and Q12: pages of 40 s, a Book that fits no page is marked for the CLI                                                                                                                                                                                                                                   |
| **C4** Searches at the same time share one model             |      1 | `#156`                 | **none**, see [P1](#p1-the-rerank-queue)                                                                                                                                                                                                                                                                                                                                    |
| **C5** The Index keeps Books the Library no longer has       |      3 | `#100`, `#496`, `#561` | [#917](https://github.com/caelum29/calibre-mcp-next/issues/917) Q9: the whole Library is the Selection; [#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q1: the refresh drops the rows                                                                                                                                                                      |
| **C6** Two Libraries share one file of state                 |      3 | `#285`, `#344`, `#388` | **none** for the Index file, see [P2](#p2-the-index-files-identity). The resume log is gone ([#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q1)                                                                                                                                                                                                            |
| **C7** A gap or a downgrade is reported as success           |      1 | `#41`                  | [#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q21: a typed error without models; [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q1 and Q2: coverage, with skipped Books counted apart. Gap: models that arrive later, [P9](#p9-models-that-arrive-while-a-server-runs)                                                                   |
| **C8** A next step names the wrong cause                     |      3 | `#559`, `#594`, `#720` | [#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q21: no keyword-only mode (`#559`, `#594`); [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q6: one code and one next step per Index state. Gaps: [error codes](#error-codes) and [P10](#p10-a-refresh-of-an-index-it-cannot-use)                                                           |
| **C9** The eval gate passes without running                  |      1 | `#416`                 | **none**, see [P3](#p3-the-eval-gates-exit-code)                                                                                                                                                                                                                                                                                                                            |
| **C10** The right passage is dropped between ranking stages  |      2 | `#604`, `#649`         | `#604`: the Baseline ([ADR-0005](adr/0005-port-semantic-search-behind-the-eval-gate.md), [#841](https://github.com/caelum29/calibre-mcp-next/issues/841) Q4), seen only by its rerank-on tier, and the old test named in the note. `#649`: accepted, no reserved rerank seats ([#841](https://github.com/caelum29/calibre-mcp-next/issues/841), "Decided earlier and kept") |
| **C11** The Index and the query split or stem a word wrongly |      3 | `#634`, `#654`, `#741` | The Baseline holds the fixes of `#634` and `#654` ([#841](https://github.com/caelum29/calibre-mcp-next/issues/841) Q4); [#927](https://github.com/caelum29/calibre-mcp-next/issues/927) fixes `#741` after parity                                                                                                                                                           |
| **C12** Front or back matter is taken for body text          |      2 | `#625`, `#722`         | `test/domain/outline/structure/front-matter-625.test.ts` and `matter-kind-722.test.ts`; the Baseline's matter traps                                                                                                                                                                                                                                                         |
| **C13** A figure is lost or cut on its way into the Index    |      2 | `#101`, `#428`         | **none**, see [P4](#p4-figure-rows-of-the-index)                                                                                                                                                                                                                                                                                                                            |
| **C14** An excerpt opens in the middle of a sentence         |      1 | `#657`                 | [ADR-0017](adr/0017-port-old-domain-with-its-tests-as-characterization.md): the excerpt window is ported with its old `test/semantic/snippet.test.ts`, which pins this case                                                                                                                                                                                                 |
| **Total**                                                    | **26** |                        | 10 classes covered, 4 with "none"                                                                                                                                                                                                                                                                                                                                           |

Notes on four rows:

- **C1.** ADR-0011 says that the Old server's index-busy lock is ported. That lock did not keep a second process off
  ([#919](https://github.com/caelum29/calibre-mcp-next/issues/919)); its claim replaces it, and [#856](https://github.com/caelum29/calibre-mcp-next/issues/856) proposes the amending ADR.
- **C10, C11.** ADR-0005 says that `#634` and `#654` are fixed after parity. That line is out of date: both fixes are in the
  Baseline ([#841](https://github.com/caelum29/calibre-mcp-next/issues/841) Q4), and
  [#856](https://github.com/caelum29/calibre-mcp-next/issues/856) proposes that amendment too. The Baseline shows a passage
  lost in the ranking only for its own Golden queries.
- **C10, `#604`.** The Baseline's hash tier in `pnpm test` runs without the rerank, so it cannot see this bug come back; only
  the rerank-on tier of `pnpm eval --gate`, on the Mac, can. The Old server's fix changed 0 lists in the hash tier and 19
  hybrid lists with the rerank on (its 17-book fixture, the re-freeze log of old commit `e41a8fbf`). What holds it in
  `pnpm test` is the old `test/semantic/library-candidates-604.test.ts`, which needs no model. It pins the choice of the
  second candidate, the cap of 30 pairs, and the fused order when the rerank is off or fails. ADR-0017 ports it with the
  ranking; its hand-written fake of the Index gives way to the real store in memory
  ([#946](https://github.com/caelum29/calibre-mcp-next/issues/946) Q3), and its assertions stay.
- **C12.** The two tests named in the row cover the classifier. The other half of `#625`, an EPUB section that runs past
  its end ([#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q19), is held by
  `test/domain/outline/structure/epub-section-end-987.test.ts`.

### Items of the "killed earlier attempts" list

| Item                                         | Where it belongs                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Calibre has no OCR, and PDF converts worst   | **C7**: a scan has no text to index; [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q2 counts it apart and `book_not_indexed` says why |
| Clients drop `structuredContent` or the text | **C7**: a warning in one channel is a silent one; [ADR-0010](adr/0010-results-readable-in-both-channels.md) and `test/catalog/channel-parity.test.ts`   |
| The GUI lock on `calibredb`                  | Outside: [ADR-0002](adr/0002-writes-over-content-server-http.md); the Index is our own file                                                             |
| `-32602`, arguments sent as strings          | Outside: `test/catalog/input-coercion.test.ts` runs over every tool                                                                                     |
| stdout is the JSON-RPC stream                | Outside: `test/e2e/stdio.test.ts`; the CLI writes its progress to stderr ([#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q4)           |

These items are not issues, so the count of 26 leaves them out. Two more classes the ticket names as covered have no issue
in this scope: Content Server shape drift ([ADR-0015](adr/0015-content-server-tests-replay-recorded-responses.md)) and
unconfirmed writes ([ADR-0027](adr/0027-an-unconfirmed-write-is-checked-by-one-read.md)).

## Classes the `bug` label misses

The verdicts of [#847](https://github.com/caelum29/calibre-mcp-next/issues/847) and the map name failure classes whose old
issues have no `bug` label, or are the second half of one that has. They are outside the count. The covered ones (a cache
that misses another process's commit `#337`, a metadata edit that embeds a Book again `#244`, a hit the reader cannot open
`#28`) are in the table of that ticket. These four are left, one with an open ticket and three with no check:

| Class                                               | Old issues            | Check that covers it                                                                                                                                 |
| --------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **U1** A large download dies on a total time limit  | second half of `#100` | [#158](https://github.com/caelum29/calibre-mcp-next/issues/158), open, see [P5](#p5-the-time-limit-of-a-format-download)                             |
| **U2** A busy Index is reported as a damaged one    | `#440`, `#442`        | **none**, see [P6](#p6-busy-damaged-and-incompatible)                                                                                                |
| **U3** An offset outlives a change of the Book text | `#136`                | **none**: [#913](https://github.com/caelum29/calibre-mcp-next/issues/913) Q13 leaves it to the spec, see [P7](#p7-an-offset-into-an-older-book-text) |
| **U4** A stray rejection ends the server            | `#73`                 | **none** for model code, see [P8](#p8-a-rejection-nobody-awaits)                                                                                     |

## Accepted decisions

### P1. The rerank queue

**Class C4. A seam for the Semantic spec.** Nine searches at once all timed out in the Old server. Its fix let one rerank
run and two wait, and gave later searches the fused order.
[#847](https://github.com/caelum29/calibre-mcp-next/issues/847) ports the queue as is, and no decision says that a search
without its rerank must say so.

> **Seam: the ranking use-case over a `Reranker` that can answer "busy".** One model inference runs at a time. A search past
> the queue's limit answers with the fused order before the client's timeout, and its result says in both channels that it
> was not reranked. Test: four searches at once on a slow fake; all four answer, and the fourth carries the notice.

### P2. The Index file's identity

**Class C6. A seam for the Semantic spec.** Calibre tells Library IDs `Books` and `books` apart, and the default macOS file
system does not. The Old server refused the second Library, because its files already existed
(`#388`, decided on 2026-11-05). This server builds its Index fresh, so the name can rule the collision out.

> **Seam: the function from a Library ID to its Index file name.** Two different Library IDs never give the same name, also
> when letter case is ignored or characters are replaced: the name carries a short hash of the raw Library ID. The Index
> stores its Library ID, and opening it for another Library is `index_incompatible`. Test: `Books` and `books`, `a:b` and
> `a_b`; and a file copied under another Library's name.

### P3. The eval gate's exit code

**Class C9. A seam for the Semantic spec, in its first ticket (the eval gate port).** The Baseline cannot catch a gate that
does not run. [#847](https://github.com/caelum29/calibre-mcp-next/issues/847) asks for a plain entry file, with no test.

> **Seam: `pnpm eval --gate` as a process.** It exits 0 only after it printed its verdict over every Golden query of the
> tier. Missing models, an empty query set or a crash exit with another code. Test: run the command with no models and read
> the exit code.

### P4. Figure rows of the Index

**Class C13. A seam for the Semantic spec.** 14 EPUB Books had none of their figures in the Index, and captions were stored
cut to their first line. In both cases the inventory was right and the step after it lost the data. The Figures golden set
([#853](https://github.com/caelum29/calibre-mcp-next/issues/853)) stops at the inventory.

> **Seam: figure inventory and Book text in, the Index's figure rows out.** Every captioned figure of the inventory has
> exactly one row with the inventory's whole caption. A figure with no place in the text has the `unplaced` flag
> ([#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q19) and is never dropped. Test: a wrapped caption, and an
> EPUB whose captions do not match the text.

### P5. The time limit of a Format download

**Class U1. Recorded in [#158](https://github.com/caelum29/calibre-mcp-next/issues/158)**, which describes the same limit for a remote Library. Read in the code: one
request has 10 s for the whole body (`requestTimeoutMs`) and a read 25 s with its retries (`totalDeadlineMs`), so
`calibre_read_book` has the limit today. Which Books of a real Library go over it was not measured.

> **Decision:** a Format download is limited by a stall, a limit that every received chunk restarts, and not by a total for
> the whole file. The caller sets the total: a tool call keeps one below the client's timeout, an Index build from the CLI
> has none.

The Old server hit its limit at 120 s with a 183 MB PDF (`#100`) and made the same change.

### P6. Busy, damaged and incompatible

**Class U2. A seam for the Semantic spec, with two candidates in [Error codes](#error-codes).**

> **Seam: opening the Index file.** The answer is one of: ready, missing, incompatible, damaged, busy.
> A lock held by another process is busy after a short wait and never damaged. `calibre_status` waits less than a search, so
> a lock never stalls it. Test: a file locked by a second connection, a file of random bytes, a file of another schema
> version.

### P7. An offset into an older Book text

**Class U3. A seam for the Semantic spec for changed rules; a replaced file is left behind.** A Passage's offset points into the
text the Index was built from, and `calibre_read_book` reads the current one.

- **The normalisation rules changed.** The coverage already knows each Book's Text rules version
  ([#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q1), so saying it costs no request.
- **The file was replaced in Calibre.** Left behind for the search: a check would read every hit's Book on each search,
  which [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q1 refused. The excerpt is still what the Index holds, and the next refresh mends the offset.
- **`calibre_read_book` with such an offset.** Left behind: it reads the current text at that offset, and past the end it
  answers `invalid_position`, as today. It cannot know which text the offset came from without a new argument. The agent
  finds the place again with `calibre_search_in_book` and words of the excerpt.

> **Seam: the Passage of an outdated Book.** When the Text rules version of a hit's Book is not the server's, the Passage says
> in both channels that its offset may have moved. A refresh replaces a Book's chunks, offsets and Text fingerprint in one
> transaction.

### P8. A rejection nobody awaits

**Class U4. A seam for the Semantic spec.** A promise that failed after its caller had stopped waiting could end the Old
server (`#73`). Here `src/main.ts` logs any stray exception and exits on purpose, so the cause survives and the server does
not. Model inference brings the calls that can fail late: a search that timed out, a rerank that was cancelled. The rule in
`main.ts` stays.

> **Seam: the `Embedder` and `Reranker` adapters.** Every failure comes back as a `Result`, also one that arrives after the
> caller was cancelled or timed out. Test: a model that rejects after the cancel; the process goes on and answers the next
> call.

### P9. Models that arrive while a server runs

**Class C7, the second half of `#41`: a library installed later was not found until a restart. A seam for the Semantic spec.**
The CLI downloads the models while a client's server is already running
([#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q21), and no decision says that this server then finds them.
In the Old server only a missing model library stayed failed until a restart; any other failed load was tried again on the
next call. The old `embedder-load.test.ts` and `reranker-load.test.ts` pin both. The library is a regular dependency here,
so only the second test of each has a successor.

> **Seam: the `Embedder` and `Reranker` adapters over the models folder.** Neither remembers that model files were absent or
> did not load. The first call after `models download` finishes works with no restart, so the next step of `models_missing`
> and of `models_unusable` (E3) never asks for one, and `calibre_status` says that the models are there. Test, on one
> adapter: a call with an empty folder, then with a broken file, then with the right files; the answers are
> `models_missing`, `models_unusable` and a result.

### P10. A refresh of an Index it cannot use

**Class C8, next to `#720` and P6. A seam for the Semantic spec.** Two decisions meet here and neither names the case.
[#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q2 lets `calibre_refresh_index` work "from any state", and
means an empty or far-behind Index; [ADR-0060](adr/0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md)
repeats the words without that limit, so P10 narrows them. [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q6 gives
`index_incompatible` the next step "delete the file, `index build`". In the Old server the steer named the build with
`force=true`, which refused the same file. The case returns with every change of the schema, since each one is
`index_incompatible` ([#946](https://github.com/caelum29/calibre-mcp-next/issues/946) Q4).

> **Seam: the use-case that advances the Index, over an opened Index file.** On an incompatible Index it changes nothing and
> answers `index_incompatible` with the one next step of that code in [Error codes](#error-codes); on a damaged one,
> `index_damaged` (E1) the same way. It never deletes or replaces the file, and `index build` from the CLI answers alike. No
> text names `calibre_refresh_index` as the way out of either state. Test: a file of another schema version and a file of
> random bytes; the answer has the code, and the file's bytes are the same after the call.

## Error codes

The starting set of [#943](https://github.com/caelum29/calibre-mcp-next/issues/943) Q6 against the classes. The candidates are
accepted as input; the spec decides the codes.

| Code                 | Classes it covers | Finding                                                                                                               |
| -------------------- | ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `index_missing`      | C7, C8            | Fits. When the models are missing too, `models_missing` should come first, because `index build` refuses without them |
| `index_incompatible` | C6, C8            | Fits. Its next step must name `-wal` and `-shm` beside the Index file, as the Old server's did after `#720`           |
| `models_missing`     | C7, C8            | Fits files that are absent. It names the wrong cause for files that are there and do not load                         |
| `book_not_indexed`   | C7, C8            | Fits. The reason has to pick the next step: a refresh never helps a scan                                              |
| `index_busy`         | C1                | Fits a second writer. A reader that meets a lock has no code                                                          |

No code needs another name. Four candidates:

| Candidate                            | The wrong cause it prevents                                                                                                                                | Next step                                      | Accepted                                                                                |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| **E1** `index_damaged`               | A broken file called "built with another model or schema" (U2)                                                                                             | Delete the Index files, `index build`          | Add                                                                                     |
| **E2** `index_busy` for a reader too | A locked Index called damaged or missing (U2)                                                                                                              | Try again in a few seconds                     | Widen the code, add none. This changes Q6, which keeps `index_busy` for a second writer |
| **E3** `models_unusable`             | "Not in the Data directory" for files that are there and fail their checksum or do not load (C8, the mistake of `#559`)                                    | `models download` again                        | Add                                                                                     |
| **E4** `disk_full`                   | A full disk during a commit shown as `internal`; [#919](https://github.com/caelum29/calibre-mcp-next/issues/919) Q10 asks for a typed error and names none | Free the space the message names, run it again | Add                                                                                     |

Old codes with no successor: `library_id_collision` (P2 makes it impossible), `index_build_failed` (a Book that fails is a
skipped Book with its reason, [#919](https://github.com/caelum29/calibre-mcp-next/issues/919)) and the model half of
`dependency_missing` (the model library is a regular dependency,
[#843](https://github.com/caelum29/calibre-mcp-next/issues/843) Q21). A skipped rerank (P1) is a notice in a result, not an
error.

## Appendix: one line per Old issue

### In scope: 26

| Old issue | Class | First point of failure                                                                                                     |
| --------- | ----- | -------------------------------------------------------------------------------------------------------------------------- |
| `#41`     | C7    | The model library was missing from the bundle; the build fell back to keyword-only and reported no failure                 |
| `#100`    | C5    | A full build only added and updated, so 21 deleted Books stayed searchable. Its second half, a 120 s download limit, is U1 |
| `#101`    | C13   | Captions of the EPUB inventory matched nothing in the converted text, so 14 Books placed no figure                         |
| `#156`    | C4    | Nine searches at once shared one model with no queue, and all of them timed out                                            |
| `#196`    | C1    | Two server processes opened one Index with no wait on its lock: 41 of 63 Books failed                                      |
| `#197`    | C2    | Chunks were committed without their embeddings, and the freshness check then skipped those Books                           |
| `#245`    | C3    | Progress was sent per finished Book, so one large Book ran past the client's timeout and was committed later               |
| `#284`    | C3    | The rest of `#245`: a client that ignores progress still saw a timeout for work that succeeded                             |
| `#285`    | C6    | One resume log for all Libraries: the second Library skipped Books whose ids were already in it                            |
| `#344`    | C6    | Replacing characters in a Library ID gave two Libraries one log name                                                       |
| `#388`    | C6    | Library IDs that differ only in case gave one Index file on a case-insensitive disk                                        |
| `#416`    | C9    | Entry detection failed without an error, so the gate could exit 0 without running                                          |
| `#428`    | C13   | The figure row took the caption's first line from the marker, not the whole caption from the inventory                     |
| `#496`    | C5    | A merge or a removal did not touch the Index, and the search did not check that a Book still exists                        |
| `#559`    | C8    | The message was chosen by the build mode, not by whether the model was installed                                           |
| `#561`    | C5    | A removed Book was pruned and also built, so the build reported its 404 as a failure                                       |
| `#594`    | C8    | The hint did not look at what was built, and proposed a forced rebuild of a complete Book                                  |
| `#604`    | C10   | Fusion by Book kept only the vector half's chunk, so the keyword half's passage never reached the rerank                   |
| `#625`    | C12   | A title-page entry at the start of the outline ended the search for front matter                                           |
| `#634`    | C11   | The query was split and stemmed, while the Index kept `c++` and `node.js` whole                                            |
| `#649`    | C10   | Fusion can keep one half's top hit out of the rerank pool; measured as 1 miss in 105 queries and closed unbuilt            |
| `#654`    | C11   | Ukrainian words went through the Russian stemmer, so the forms of one word got different stems                             |
| `#657`    | C14   | With no query word in the chunk, the excerpt fell back to the chunk's first character                                      |
| `#720`    | C8    | About seven copies of the rebuild step drifted apart; some named a step that could not work                                |
| `#722`    | C12   | The test for prose rejected index pages whose lines the converter had joined                                               |
| `#741`    | C11   | The stemmer's word pattern has no combining marks, so a stress mark splits a word in two                                   |

### In the ticket's starting set, dropped: 5

| Old issue | Where it failed first                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------- |
| `#246`    | The cover board Widget's second request; the searches themselves answered correctly                     |
| `#251`    | Calibre full-text search through `calibredb`, and a 404 of a Write tool; "index" there is Calibre's own |
| `#340`    | The highlight in excerpts of Calibre full-text search                                                   |
| `#551`    | The window of the reading tool, not the Index's chunker; `test/domain/reading/content-chunk.test.ts`    |
| `#553`    | The figure inventory, which called an EPUB section a page; it belongs to the Figures slice              |

24 of the starting set's 29 stay, and `#101` and `#741` were added: 26.

### Read and left out

These `bug` issues touch Semantic search and fail first elsewhere: `#199` and `#227` (one channel only, in other tools),
`#552` (limits clamped for every tool), `#560` (EPUB text rules, ported with the Book text), `#422` (pairing captions with
images in the inventory). The other `bug` issues were left out by their titles.
