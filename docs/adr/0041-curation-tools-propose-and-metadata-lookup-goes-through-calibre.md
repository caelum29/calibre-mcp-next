---
status: accepted
date: 2026-12-08
---

# Curation tools propose and never write; metadata lookup goes through Calibre's `/metadata-download`

Amended by [ADR-0043](0043-book-merge-rebuilds-calibres-gui-merge-from-content-server-steps.md): `calibre_merge_books`, the Curation
Slice's one write, sits in the `write` Toolset and `WriteModule`, so the rule here has no exception.

Decided with Artem on 2026-12-08, grilling
[#238](https://github.com/caelum29/calibre-mcp-next/issues/238#issuecomment-7521222649) (Q1–Q3, Q8,
Q9, Q12, Q19).

The Old server found what is wrong with a Library's metadata (`calibre_quality_report`), looked up
better metadata online (`calibre_recover_metadata`) by calling Open Library and Google Books from
Node, and wrote an ISBN found in a Book's text (`calibre_extract_isbn`, `apply: true`, as found,
without ISBN-13). The rewrite ports this work after the three Slices of
[ADR-0001](0001-port-by-vertical-slices.md), together with duplicates and merge (#445) and Bundles
(#446).

## Decision

- **A fourth Slice, Curation**, after Read and Write and beside Semantic search: #238, #445, #446,
  with its own tracking issue, and its tools in a `curation` Toolset.
- **Curation tools that find or look up metadata only propose.** `calibre_check_metadata` (the
  **Metadata checks** of a Library), `calibre_find_isbn` (an ISBN from the text of a Book already in
  the Library) and `calibre_lookup_metadata` (online lookup for one Book) are read-only. Each returns
  a **Metadata proposal**: `changes` in the shape `calibre_update_book` takes, so every write goes
  through the existing write path, which writes an ISBN as ISBN-13
  ([ADR-0033](0033-this-server-writes-an-isbn-as-isbn-13.md)), checks an Unconfirmed write with one
  read ([ADR-0027](0027-an-unconfirmed-write-is-checked-by-one-read.md)) and keeps the Library
  spelling ([ADR-0039](0039-update-tools-keep-the-library-spelling-of-every-category-item.md)). A
  proposal fills only missing or weak Fields and never overwrites good ones, as the Old server's did.
- **Online lookup goes only through Calibre's `/metadata-download/*`** (Calibre 9.19+), with the
  metadata sources the Library's owner configured in Calibre; on an older Calibre the lookup answers
  `calibre_too_old`. This server makes no requests of its own to book databases.
- **`calibre_find_isbn` is a tool of its own**, reversing the #232 grilling's "no separate ISBN tool":
  finding an ISBN in a Book's text needs neither the network nor Calibre 9.19, and it is the step the
  `no_isbn` check points to. `calibre_lookup_metadata` reuses the same use-case for a Book with no
  ISBN.

## Considered options

- **Lookup from Node, as the Old server did.** Works with any Calibre version. Rejected: it adds
  outside services, their keys, limits and response shapes to this server, while Calibre already runs
  the sources its owner chose and returns their results without writing
  (`docs/research/write-path.md`); [ADR-0002](0002-writes-over-content-server-http.md) already routes
  everything through the Content Server.
- **Tools that write after a Confirmation** ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)).
  One call fewer per Book. Rejected: it would be a second write path for the same Fields, and a
  lookup of one Book takes seconds, so a bulk write waits for Tasks (#10) anyway.

## Consequences

`calibre_lookup_metadata` sets `openWorldHint: true`, the exception
[ADR-0008](0008-narrow-tools-for-host-tool-search.md) foresaw. With the Write gate off the proposals
still come back, with one line saying writes are off; the human can apply them in Calibre. Without
Calibre 9.19 only the lookup is missing: the Metadata checks and `calibre_find_isbn` still work.
