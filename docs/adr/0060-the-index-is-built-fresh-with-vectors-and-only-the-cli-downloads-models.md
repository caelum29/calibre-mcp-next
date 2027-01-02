---
status: accepted
date: 2026-12-27
---

# The Index is built fresh, always with vectors, and only the CLI downloads models

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Amended by [ADR-0063](0063-a-book-text-read-gets-its-limit-and-names-the-cause-of-a-failure.md): the three
kinds of time limit a read of a Book text can have, and the code of a download that used it up (Round 8, Q3);
which failures the Index remembers, by their cause and not by `retryable` (Round 8, Q4); a Book that timed out
as the first of its refresh page is one for the CLI (Round 6, Q6).
Amended by [ADR-0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md): `calibre_status` always says
where the Index stands, one line while it is not built (Round 7, Q4).
Amended by [ADR-0065](0065-the-outline-says-what-kind-of-text-a-chunk-is.md): the Index also stores the Outline rules
version per Book, and a changed one makes only sections and matter kinds again.
Amended by [ADR-0066](0066-the-index-stores-a-version-of-every-rule-it-was-made-by.md): the Index also stores a Figure
rules version, a Chunk rules version and the version of the model library per Book, a Book is outdated by the version of
any rule, a text that came out the same is not embedded again, a metadata edit embeds the metadata text, and `index build --within <expr> --again` makes a Selection again.
Amended by [ADR-0067](0067-a-next-step-names-the-whole-command-and-the-models-have-a-folder.md): a next step prints the
whole command, and the models folder can be named apart from the Data directory.

Amends [ADR-0011](0011-full-index-build-runs-from-the-cli.md): what a build and a refresh share, how one
writer is kept, and who downloads the models. Amends
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md): the limit of the Book text
cache is a setting (Round 8, Q2). Keeps
[ADR-0006](0006-next-becomes-calibre-mcp-1-0.md): no Index is shared with the Old server. Written from the
closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Grilling round 6: one Index build module for the CLI, the refresh tool and a later Task](https://github.com/caelum29/calibre-mcp-next/issues/919), "Round 6";
- [Can next reuse the Old server's version-5 Index?](https://github.com/caelum29/calibre-mcp-next/issues/844), "Index reuse";
- [Catalog prototype: names, descriptions and schemas of the new and changed tools](https://github.com/caelum29/calibre-mcp-next/issues/851), "Catalog prototype".

Three records were decided with Artem on 2026-12-27 after this ADR was written, and one document was
accepted. Every sentence that cites one of them was added later, on [the pull request that brought them](https://github.com/caelum29/calibre-mcp-next/pull/948):

- [Grilling round 7: Index coverage, one port for the status and the searches](https://github.com/caelum29/calibre-mcp-next/issues/943), "Round 7";
- [Grilling round 8: batch reads of Book text for the Index build](https://github.com/caelum29/calibre-mcp-next/issues/945), "Round 8";
- [Grilling round 9: the shape of the Semantic slice's code](https://github.com/caelum29/calibre-mcp-next/issues/946), "Round 9";
- [the failure taxonomy of the Old server's Semantic search and Index bugs](../failure-taxonomy.md), "Taxonomy".

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose. "Text rules version"
and "Format stamp" are words of [Grilling round 4](https://github.com/caelum29/calibre-mcp-next/issues/913):
the version of the rules that make a Book text, and the Format, size and `mtime` of a Book's file. They
enter the glossary with the tickets that build them.

The last full re-index of the Old server took 7 h 48 min for four libraries (Round 1, Q6), so what the
Index holds must not need a second one soon. The Old server could also run without vectors, and fell back to
that silently (`#41`).

## Decision

### Built fresh

- **The Old server's version-5 files are neither imported nor shared** (Round 1, Q6). Of 20 Books compared,
  the 10 without figures have the same text in both servers and the 10 with figures do not, because the Old
  server writes figure markers into the text; 68% of its largest library has figures (Index reuse).

### What it holds from day one

Only a change to Chunk text forces a full re-index, so the normalisation rules of Book text are frozen
before the large build (Round 3, Q19). From day one the Index holds:

- Chunks, with their text, offsets into the clean Book text and a matter kind;
- sections, with the fix for where an EPUB section ends;
- Figures, with label, Format, an "unplaced" flag and a `context` that ranking uses only after parity;
- one metadata row per Book with its vector, not used in ranking yet;
- a MinHash signature of each Book's text;
- a text-quality verdict per Book, as a flag only;
- per Book: language, stem version, Format and a hash of the text, so that a metadata edit re-embeds nothing;
- the description of the model it was built with: id, dimension and token counter. The `Embedder` gives the
  description, and an Index built with another one is `index_incompatible` (Round 9, Q2).

**There are no schema migrations in the first version**: any change of the schema is `index_incompatible`
and a full build. The schema above was drawn so that a second full build is not needed, and the Old server
mixed three versioning mechanisms (Round 9, Q4).

Not from day one: page furniture (`#639`), the float16 cache (`#653`) and OCR (`#640`). Stress marks in
Cyrillic words (`#741`) are fixed later by rebuilding stems only.

### Build and refresh

- **One use-case advances the Index of one Library inside a time budget** (Round 6, Q1). It indexes missing
  and stale Books, drops the rows of Books Calibre no longer holds, and writes one transaction per Book. The
  CLI calls it until nothing is left; `calibre_refresh_index` calls it once.
- **A run keeps its state in the Index.** Resuming is running it again, with no resume log and no Cursor, and
  no registry of runs in the process (Round 6, Q1 and Q5).
- **One writer at a time, by a claim with a heartbeat kept in the Index.** A second process gets a typed
  `index_busy` that names the holder and its progress; a claim without a heartbeat frees itself (Round 6,
  Q3). This replaces ADR-0011's "the Old server's index-busy lock is ported": the Old server had no lock
  between processes. The Index runs in WAL mode, and a process detects another one's commits (Round 3, Q20).
- **`calibre_refresh_index` works from any state, in pages of 40 s.** "Any state" is an empty Index or one
  that is far behind (Round 6, Q2); an Index it cannot use is under _Error codes of the Index states_ below.
  When much is left, its result tells the
  agent to stop and ask the human to run the CLI (Round 6, Q2 and Q12). A Book too long for an empty page is
  marked as one for the CLI (Round 6, Q6). Its only parameter is `library_id`, and it takes the newest added
  Books first. A Selection is for the CLI: `index build --within <expr>` (Round 6, Q8 as amended; Catalog
  prototype, Q6).
- **`calibre_refresh_index` is listed whatever the Write gate says**, because it changes the Index and never
  the Library (Catalog prototype, Q6).
- **One Book at a time** in the first version, with no worker threads (Round 6, Q9). MCP Tasks are not in it
  (Round 3, Q20); a Task would later run the same loop (Round 6, Q5).
- **Books removed or merged in Calibre leave results at once**; the refresh removes their rows (Round 3, Q20).
- **Index coverage is stated in every search result when it is incomplete**, and per Library in
  `calibre_status` (Round 3, Q20). What it counts is under _Index coverage_ below.
- **The Index remembers a failure that a retry cannot mend** (Round 8, Q4). An error with `retryable: false`
  is recorded with the Book's Format stamp and Text rules version, and a refresh tries the Book again only
  when one of them changed. `converter_missing` is tried again also when the converter is found. A
  `conversion_timeout` under the CLI's limit is recorded the same way: the CLI is the last resort, and every
  run would otherwise spend the whole limit on that Book.
- **A passing failure is not recorded**, and the Book stays "not indexed yet": a cancelled call, an
  unreachable Content Server, a timeout inside a refresh page (Round 8, Q4).
- **A build stores the texts it converts as cold cache entries** (Round 8, Q1). Such an entry does not count
  as a use, so eviction removes what a build stored before anything a human or an agent read. After a search,
  `calibre_read_book` on a found Book then answers without a conversion and reads the very text that was
  indexed. `BookTextSource` keeps one method; the request only says that the read is a batch read.
- **The limit of the Book text cache becomes a setting, 2 GB by default** (Round 8, Q2), in place of the
  fixed 500 MB of [ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md). On one Mac
  in daily use an entry took 0.79 MB on average, so 500 MB holds about 630 Books, and the cold entries of a
  larger Library would be evicted during its build. The environment variable is a Deviation of the pull
  request that builds it.
- **The caller gives a conversion its time budget** (Round 8, Q3). A refresh passes what is left of its
  page, for the download and the conversion together. The CLI limits the conversion only, so that a hung
  converter cannot stop a build of hours. A human's read keeps today's 120 s. A spent budget is the existing
  `conversion_timeout`.

### A page of a refresh

Added on 2026-12-31, decided with Artem on [the pull request of this
section](https://github.com/caelum29/calibre-mcp-next/pull/979). It says what "a page of 40 s" and "until
nothing is left" above mean, and builds on the limits of
[ADR-0063](0063-a-book-text-read-gets-its-limit-and-names-the-cause-of-a-failure.md).

- **One small domain module says which item a run may still start**: the first always, none after its moment to
  stop starting, none after a cancel. The call's cancel signal is a required part of its interface, because a
  cancelled `calibre_add_books` went on uploading for want of it. Errors, the count of what is left, a Cursor,
  progress and the time an item gets stay with the caller.
- **The runs whose rest a later call goes on with use it**: the refresh, the Folder import and the `no_text`
  check. The first commit of the refresh ticket takes the rule out of the other two, with no change in
  behaviour, and their limits (40 s and 20 s) stay different on purpose: they allow for the longest usual item. The
  snippets of `calibre_search_full_text` and the keys of `calibre_lookup_metadata` keep loops of their own:
  nothing goes on with their rest, and they have other reasons to stop.
- **The 40 s of a refresh are its end, not only the last moment to start a Book.** Reading a Book text is cut there
  (ADR-0063), and embedding looks at the clock between its batches.
- **A Book is started while any time is left**, with no smallest rest: the seconds would be idle otherwise.
  - Its text did not arrive in time: nothing is recorded, and the next page starts with it.
  - Its text is ready and the embedding does not fit what is left, by the estimate or by the clock: the text stays
    in the cache as a cold entry, and the next page starts with the Book.
  - It is marked as one for the CLI only when a whole page is not enough: for its text (ADR-0063), or for its
    embedding.
- **The CLI runs the same loop once, with no end**, over the Books that were missing or stale when it began. A
  repeat until the list is empty would never end while one Book gives an unclear failure each time. Ctrl+C is a
  cancel: committed Books stay, and running the command again goes on from there.
- **Only the refresh reports progress in the first version**, one notification per Book with the count and the book
  id (Round 6, Q12). It does not make a call last longer everywhere: Claude Desktop was reported to end a call
  after about 60 s ([claude-code#63379](https://github.com/anthropics/claude-code/issues/63379)), and Cowork to ask
  for no progress ([claude-code#58687](https://github.com/anthropics/claude-code/issues/58687)); both read on
  2026-12-31, neither tried here.

### Index coverage

- **Coverage compares the ids of the Books Calibre holds now with what the Index holds, and the Text rules
  version of each indexed Book with the server's** (Round 7, Q1). So a Book is indexed and current, outdated
  by the rules, not indexed yet, or skipped with a reason.
- **Coverage does not see a Book whose file was replaced.** Only a refresh does, since it takes each Book's
  Format stamp (Round 7, Q1).
- **Books that cannot be indexed are counted apart and do not make coverage incomplete** (Round 7, Q2). With
  431 Books, 412 indexed, 14 scans without a text layer and 5 new ones, the line of a search result says 5,
  not 19: a refresh never mends a scan, and the line would stay for ever. When only Books marked for the CLI
  are left, the line names `index build`. The reasons are the remembered failures above (Round 8, Q4).
- **One port answers coverage, in the Index store group, and `CalibreCoreModule` binds it** (Round 7, Q3). It
  answers from the Index alone, and its caller passes the ids of the Books present: a search passes the ids
  of its Selection, the status reads them with one request per Library. The status of the Read slice and the
  use-cases of the Semantic slice inject the same port, so no Slice module imports another and both show the
  same numbers.
- **`calibre_status` shows the Index only when the Toolset `semantic` is on** (Round 7, Q4): one mark on each
  Library's line, and once for the server whether the models are there and who is building when a writer's
  claim is held. With the Toolset off, the status says nothing about the Index and opens no Index file.
- **A Passage of an outdated Book says that its offset may have moved**, in both channels, when the Text
  rules version of the hit's Book is not the server's (Taxonomy, P7, which uses Round 7, Q1). A Book whose
  file was replaced is left to the next refresh: its excerpt is still what the Index holds, and
  `calibre_read_book` reads the current text at that offset (Taxonomy, P7).

### Error codes of the Index states

Four codes are the starting set (Round 7, Q6). The Taxonomy checked them against the Old server's failure
classes and kept their names; the Semantic spec decides the final set (Round 7, "After the failure
taxonomy").

| Code                 | When                                                                                                  | Next step                      |
| -------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------ |
| `index_missing`      | no Index was built for the Library                                                                    | `index build`                  |
| `index_incompatible` | it was built with another model or schema                                                             | delete the file, `index build` |
| `models_missing`     | the models are not in the Data directory                                                              | `models download`              |
| `book_not_indexed`   | a `book_id` names a Book outside the Index; the reason travels with it: not yet, no text, for the CLI | by the reason                  |

- **When the models are missing too, `models_missing` comes before `index_missing`**; the next step of
  `index_incompatible` names the `-wal` and `-shm` files beside the Index file; the reason of
  `book_not_indexed` picks the next step (Round 7, "After the failure taxonomy").
- **There is no code for "stale"**: outdated Books are a number of the coverage, and a search goes on
  answering (Round 7, Q6).
- **On an incompatible Index a refresh changes nothing and answers `index_incompatible`** with that code's
  one next step. It never deletes or replaces the file, and `index build` from the CLI answers alike
  (Taxonomy, P10, which Artem accepted on 2026-12-27 in
  [the pull request of P9 and P10](https://github.com/caelum29/calibre-mcp-next/pull/947)).
- **A search works while a build runs**: `index_busy` goes to a second writer only (Round 7, Q6). The
  Taxonomy's candidate E2 widens the code to a reader that meets a lock, which is under _Not decided_.

### Models

- **There is no keyword-only Index mode** (Round 3, Q21).
- **Only the CLI downloads the models**, about 700 MB, into the Data directory. A tool call never downloads
  (Round 3, Q21).
- **`@huggingface/transformers` is a regular dependency**, pinned as in
  [ADR-0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md) (Round 3, Q21).
- **The search tools are always listed.** Without models or an Index they return a typed error with one
  remediation text, and point to `calibre_search_full_text` and `calibre_search_in_book` (Round 3, Q21).

### The command line

- **Two commands: `models download` and `index build`** (Round 6, Q7). `index build` refuses without models
  and names the first command, so a build never downloads hundreds of megabytes unasked. It checks a floor of free
  space before it starts (Round 6, Q10).
- **`src/main.ts` stays the only process entry and the only reader of the environment.** For these commands it
  hands over to a root file that boots an application context without `McpModule`. The CLI writes its progress
  to stderr (Round 6, Q4).

## Considered options

- **Importing the Old server's Index.** Rejected: valid for about a third of the library, unless this server
  wrote the same markers into its Book text (Index reuse).
- **Keyword-only mode when models are missing.** Rejected: it produced three bugs in the Old server (`#197`,
  `#559`, `#594`), and the silent fall into it was its worst failure (Round 3, Q21).
- **No claim between processes.** Rejected: two processes embed the same Books, and one result is thrown away
  (Round 6, Q3).
- **A refresh that refuses until a first CLI build.** Rejected: one more state to explain (Round 6, Q2).
- **A second entry file with a bin of its own.** Rejected: it loosens the rules on the environment and on
  stdout (Round 6, Q4).
- **Comparing Format stamps in every search.** Rejected: a read of every Book's record on each call
  (Round 7, Q1).
- **A build that stores no text, or stores it as a read does.** Rejected: with nothing stored, the first read
  of every found Book converts it again; stored as a read, a build of 800 Books evicts everything that was
  read (Round 8, Q1).

- **One module for every loop with a time limit** (2026-12-31). Rejected: snippets and lookup keys share only a
  clock with the others.
- **A smallest rest below which no Book is started** (2026-12-31). Rejected: one more number, to save a few
  seconds of work that would be idle time.

## Not decided

- Where a refresh takes its rate of embedding from for the first Book it ever estimates (2026-12-31).
- The number of Books left above which a refresh tells the agent to stop, the heartbeat interval, when a
  claim counts as abandoned, and the free-space floor of `index build`.
- The glossary term for the writer's claim.
- The thresholds of the text-quality verdict, the MinHash parameters and the exact rule for the end of an
  EPUB section.
- The final set of error codes. The Taxonomy adds four candidates to the starting set: `index_damaged`,
  `index_busy` for a reader that meets a lock (E2, which changes Round 7, Q6), `models_unusable` and
  `disk_full`. The Semantic spec decides (Round 7, "After the failure taxonomy").
- The CLI's limit for one conversion: the spec sets the value (Round 8, Q3).
- Packing the models into the MCPB bundle: decided with the 1.0 release machinery (Round 3, Q21).
