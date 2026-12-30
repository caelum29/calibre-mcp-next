---
status: accepted
date: 2026-12-30
---

# A Book text read takes its time limit from the caller, and one table names the cause of a failure

Decided with Artem on 2026-12-30, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/PRNUMBER).

Amends [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md) (Round 8, Q3
and Q4): the shape of the time limit, and which failures the Index remembers. Amends
[ADR-0023](0023-outline-sources-are-read-at-conversion-and-cached-with-the-book-text.md): one timeout of the
Outline source reader is no longer cached. Builds on P5 of [the failure taxonomy](../failure-taxonomy.md): a
Format download is limited by a stall, and its caller sets the total.

## What was wrong

- A caller could not say how much time it has. A download had 10 s for a whole request and 25 s with its
  retries, each run of `ebook-convert` had 120 s and there may be two, and the PDF outline had 20 s.
- ADR-0060 records a failure when `retryable` is `false`. That flag says whether the model may call again, not
  whether the Book is the cause: `login_refused`, `calibre_too_old` and `bad_response` have it too, so one bad
  answer of the server would leave a good Book out of the Index until its Format changes.
- ADR-0060 does not record a timeout inside a refresh page, and a refresh takes the newest Books first. So one
  slow Book would be the first of every page, use it up, and no later Book would ever be indexed.

## Decision

### The time limit

- **A request to `BookTextSource` names one of three kinds of read**, so that a combination that makes no sense
  cannot be written. `page` and `build` are the batch reads of ADR-0060 (Round 8, Q1). Inside the module every
  limit becomes a moment, which each step compares with the clock.

| Kind             | Who                    | Download                      | Conversion                    | PDF outline                      |
| ---------------- | ---------------------- | ----------------------------- | ----------------------------- | -------------------------------- |
| `call` (default) | a tool call that reads | stall of 10 s, 45 s in all    | 120 s                         | its own 20 s                     |
| `page`           | a refresh              | stall of 10 s, the page's end | 120 s, at most the page's end | its own 20 s, at most page's end |
| `build`          | `index build`          | stall of 10 s, no total       | the length the CLI passes     | its own 20 s                     |

- **Both runs of `ebook-convert` share the limit of the conversion.** With nothing left, the second one does not
  start and the answer is `conversion_timeout`.
- **An outline that used up its own 20 s means "no Outline sources"** and is cached, as ADR-0023 says. **An
  outline cut short by the end of a page is a `conversion_timeout` of the Book**: nothing is cached or indexed.
- **A download that used up its total is a `timeout` whose text says so**: the file is large or the connection
  slow, so try another Format. A download that stalled keeps the text of today, that Calibre did not answer.
- **The other callers of a Format download keep 25 s in all, with the same stall**: `calibre_find_isbn`,
  `calibre_lookup_metadata`, the `no_text` check and `calibre_merge_books`. The `no_text` check starts its last
  Book up to 20 s into a call, so a longer download would pass the client's 60 s more often.
- **A cancelled call stops its download too**, and gives the existing `conversion_aborted`. It counts as no
  attempt and ends the retries. The client gets no answer to a cancelled call, so a new code would be seen
  only in the Server log.

### The cause of a failure

- **One domain table gives every code of a Book text failure its cause**, as the table of Server faults does. A
  new code without a row does not compile. A code that covers two causes carries the fact that tells them apart.

| Failure                                                              | Cause                                   | The Index remembers it             |
| -------------------------------------------------------------------- | --------------------------------------- | ---------------------------------- |
| `unreachable`, `login_required`, `login_refused`, `calibre_too_old`  | the Content Server                      | no                                 |
| `server_error`, `bad_response`, `timeout` without an answer          | unclear: the Content Server or the Book | no                                 |
| `no_text_layer`, `file_encrypted`, `file_corrupted`                  | the Book                                | yes                                |
| `format_file_missing` (new)                                          | the Book                                | yes                                |
| `no_extractable_format`                                              | the Book                                | yes, with "no Format" as its stamp |
| `extraction_failed` with an exit code                                | the Book or the converter               | yes, with the converter's version  |
| `extraction_failed` of a converter that was killed or did not start  | this computer                           | no; it becomes `retryable: true`   |
| `converter_missing`                                                  | the converter                           | yes, as in ADR-0060                |
| `conversion_timeout`, `timeout` of a download that used up its total | the limit                               | by the rule below                  |
| `conversion_aborted`                                                 | the call                                | no                                 |
| `book_not_found`                                                     | the Book left the Library               | no; the refresh drops its rows     |

- **A remembered Book is tried again when its Format stamp or the Text rules version changed**, as in ADR-0060.
  An `extraction_failed` is tried again also when the converter's version changed: one broken release of
  Calibre would otherwise leave many Books out for good. A Book with no Format to extract is tried again when
  it gets one.
- **A limit that ran out is remembered in two cases.** In a build it is, as in ADR-0060. In a refresh the Book is
  marked as one for the CLI when it was the first of its page, so it had all the time a page can give. A later
  Book of a page had only what was left: it is not recorded, and the next page starts with it.
- **`format_file_missing` is a new error code.** Calibre lists the Format but its file is gone, and Calibre
  answers 404 with "No epub format for the book". It holds wherever Calibre serves a Format file, the Reader and
  the merge included. It takes the place of a `bad_response` that sent the human to check the server's URL. Any
  other 404 stays `bad_response`.

### What a run does with a failure

- **A failure of the Content Server stops an Index run at once.** After an unclear one the run goes on to the
  next Book and records nothing; three in a row stop it. A cancelled call stops it and records nothing.
- **The `no_text` check reads the same table for the failures that are surely the server's**, so
  `calibre_too_old` stops it too. The rule of three is for the Index only.

### The shared steps

- **One domain function downloads a Format, extracts its text and checks the text layer**, with the reads
  handed in. The Book text use-case, the `no_text` check and the ISBN scan call it, and each keeps its own page
  bound, its own choice about the cache and its own reading of a failure. The probe of a file to add stays
  apart: it reads a local file.

## Considered options

- **A deadline alone, or a length alone.** Rejected: a refresh knows a moment and the CLI knows a length, and
  each would have to work the other one out.
- **Two optional numbers on the request.** Rejected: four combinations for three callers.
- **A mark "Outline sources not read" on a cached text.** Rejected: a new state in the cache, and reading them
  later downloads the file again, which ADR-0023 refused.
- **The cause as a field on each error.** Rejected: each place that builds an error would decide it again.
- **A new code `cancelled`** ([#155](https://github.com/caelum29/calibre-mcp-next/issues/155)). Rejected: see
  above.
- **Recording every `bad_response`.** Rejected: one answer of a proxy would leave good Books out.

## Consequences

- **A Book whose conversion takes longer than the client waits stays unreadable there.** The client cancels the
  call, and a cancelled conversion caches nothing. The code takes 60 s for a client's default. After an
  `index build` the text is in the cache.
- On a very busy computer an outline can use up its own 20 s, and the Book then has no Outline sources until its
  file changes.
- An `ebook-convert` that fails late leaves its second run less time than today.
- A Book that always gives an unclear failure is met again by every run. That costs one request for a
  `bad_response`, and up to three attempts for a download that always stalls.
- The tickets change the same files, so they run one at a time:
  [#914](https://github.com/caelum29/calibre-mcp-next/issues/914),
  [#915](https://github.com/caelum29/calibre-mcp-next/issues/915), the download (its stall, its total and its
  cancel), the limit of a Book text read, the table of causes. The rest of
  [#158](https://github.com/caelum29/calibre-mcp-next/issues/158) stays there. What the Index remembers and when
  a run stops come with the Index build.
