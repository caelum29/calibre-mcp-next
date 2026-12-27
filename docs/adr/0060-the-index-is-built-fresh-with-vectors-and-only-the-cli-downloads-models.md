---
status: accepted
date: 2026-12-27
---

# The Index is built fresh, always with vectors, and only the CLI downloads models

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Amends [ADR-0011](0011-full-index-build-runs-from-the-cli.md): what a build and a refresh share, how one
writer is kept, and who downloads the models. Keeps
[ADR-0006](0006-next-becomes-calibre-mcp-1-0.md): no Index is shared with the Old server. Written from the
closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Grilling round 6: one Index build module for the CLI, the refresh tool and a later Task](https://github.com/caelum29/calibre-mcp-next/issues/919), "Round 6";
- [Can next reuse the Old server's version-5 Index?](https://github.com/caelum29/calibre-mcp-next/issues/844), "Index reuse";
- [Catalog prototype: names, descriptions and schemas of the new and changed tools](https://github.com/caelum29/calibre-mcp-next/issues/851), "Catalog prototype".

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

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
- per Book: language, stem version, Format and a hash of the text, so that a metadata edit re-embeds nothing.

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
- **`calibre_refresh_index` works from any state, in pages of 40 s.** When much is left, its result tells the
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
  `calibre_status` (Round 3, Q20).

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

## Not decided

- The number of Books left above which a refresh tells the agent to stop, the heartbeat interval, when a
  claim counts as abandoned, and the free-space floor of `index build`.
- The glossary term for the writer's claim.
- The thresholds of the text-quality verdict, the MinHash parameters and the exact rule for the end of an
  EPUB section.
- What a search does when the text a Book was indexed from differs from its current Book text.
- Packing the models into the MCPB bundle: decided with the 1.0 release machinery (Round 3, Q21).
