---
status: accepted
date: 2026-12-27
---

# One tool searches by meaning, and its hit is always a Passage with a locator

Amended by [ADR-0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md): there are no Toolsets, so
its tools are always listed.

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Refines [ADR-0008](0008-narrow-tools-for-host-tool-search.md) and
[ADR-0010](0010-results-readable-in-both-channels.md) for the Semantic slice. Amends
[ADR-0024](0024-content-server-endpoints-map-to-task-tools.md): replaces its section _Semantic search adds no
tools_. Written from the closed
tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 2: what the agent sees](https://github.com/caelum29/calibre-mcp-next/issues/842), "Round 2";
- [Catalog prototype: names, descriptions and schemas of the new and changed tools](https://github.com/caelum29/calibre-mcp-next/issues/851), "Catalog prototype".

One record was decided with Artem on 2026-12-29, after this ADR was written. Every sentence that cites it was
added later, on [the pull request that brought it](https://github.com/caelum29/calibre-mcp-next/pull/954):

- [Do `variants[]` recover the cross-lingual misses?](https://github.com/caelum29/calibre-mcp-next/issues/850), "Variants measurement".

The section _The place of an offset_ was decided with Artem on 2026-12-31 and added later, on
[the pull request that brought it](https://github.com/caelum29/calibre-mcp-next/pull/963). It says how the
code gives the Section label and the Page label of a hit.

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

ADR-0008 splits a tool when a parameter changes the shape of its result. A missing date and chapter cost an
agent two calls per Passage, and it could not tell where the Passage's section ends (Round 1, Q2; Round 2, Q11).

## Decision

### The tool

- **`calibre_find_passages` is the one new tool for Passages**, beside `calibre_find_books`. It has no
  `scope`, `target` or `mode`: it always ranks by Hybrid ranking (Round 2, Q8 and Q10).
- **`calibre_search_full_text` and `calibre_search_in_book` stay the exact-word tools** and point to it for
  a search by meaning (Round 2, Q8). They get no `ranking` parameter: this replaces _Semantic search adds no
  tools_ in ADR-0024, as Artem confirmed on 2026-12-27, on the pull request of this ADR.
- **Caption search is a tool of its own**, `calibre_find_figures`, because its hit has another shape
  (Round 2, Q8 and Q14; [ADR-0061](0061-figures-are-pointers-and-markers-live-only-in-the-indexs-view.md)).
- **`book_id` or `within`, a Search expression, sets the bounds.** One Book selected: the Passages are ranked
  inside it. Several: the best Passage of each Book. None: the result says so and points to
  `calibre_find_books` (Round 2, Q9).
- **`query` is the question, and it alone goes to the rerank. `variants[]`, at most 3, are Query variants**:
  they only widen the candidates of both halves. There is one rerank, over a pool of 30 (Round 2, Q10).
- **`variants[]` stays, and the tool's description asks for an English variant on the first call** when the
  question is in another language (Variants measurement). The weak-result hint alone is not enough:
  `low_confidence` marked only 1 of the 4 misses of the plain question among the 15 judged cross-lingual queries. On the live library,
  with one variant against none, hit@5 went from 8 to 10 of 11 Ukrainian and Russian queries, where the
  variant was a translation, and from 74 to 81 of the 90 judged queries that are not cross-lingual, where it
  was English keywords. No query lost its hit in the top 5. One of the 4 misses stays (`xling-01`):
  the rerank of the Russian question scores the English Book near zero.
- **`limit` is 10 by default and at most 15, with no Cursor** (Catalog prototype, Q4 as corrected on
  2026-12-27). A list below the rerank pool is not reranked, so there is no next page. Inside one Book a
  Passage is a whole Chunk, 1,838 characters at the median, so 15 are about 7,000 tokens and stay under
  ADR-0010's 8K; 30 would be about 14,000.

### The hit

- **A hit is always a Passage with a locator, in both channels** (Round 2, Q8 and Q11):
  - `book_id`, title, authors, publication year and Format;
  - its offset and a fenced excerpt: 800 characters when many Books are searched, the whole Chunk when one is;
  - the Section label (the last 3 title levels) with the section's start and end;
  - the Page label;
  - the matter kind, when it is not body text;
  - `more_in_book`, the number of further Passages of this Book in the rerank pool.
- **No raw scores.** The order and `low_confidence` carry the meaning (Round 2, Q11).
- **The locator ships first, in the Read slice, without the Index** (Round 2, Q11 and Q12). Passages of
  `calibre_search_in_book` gain section and page. A window of `calibre_read_book` says where it starts, and
  the tool takes `until`, an offset to read up to. `calibre_search_full_text` gains the publication year
  only, since Calibre full-text search has no place below the Book.

### The place of an offset

Before this, each caller joined the page breaks and the Outline by its own code, and no interface gave the
Section label.

- **One pure domain module answers for every caller.** From a Book text and its Outline sources it builds one
  plain value, the sections and the page starts, and from that value it answers the Place (GLOSSARY) of any
  offset. A call builds the value once and hands it on; nothing keeps it between calls. Measured on a synthetic
  PDF of 800 pages and 795 sections: 12 ms to build, 0.4 ms for 30 answers.
- **The Index stores that same value for each Book and asks the same module**, so a Passage of
  `calibre_find_passages` and one of `calibre_search_in_book` follow one rule. The value belongs to the text the
  Index was built from: that an offset may have moved since is still said by the Passage
  ([P7 of the failure taxonomy](../failure-taxonomy.md#p7-an-offset-into-an-older-book-text)).
- **What is not known is not shown.** An offset before the first section, or in a Book without an Outline, has
  no Section label. Front matter has its own title as the label. Only a PDF has Page labels.
- **A PDF whose Book text has no page break has unknown pages, and is treated as a scan is.** `pdftotext` ends
  every page with a page break, a PDF of one page too; `ebook-convert`, used when poppler is missing, writes
  none. `calibre_show_book` opens the page asked for with the page count unknown and refuses an offset with the
  reason; the Reader has no Outline. The result does not say that the
  Book text is missing, since `calibre_read_book` can read it.
- **The Place is that of the start**: of the match for a Passage, not of the excerpt around it, and of the first
  character that is not white space for a window of `calibre_read_book`. A window that follows a Cursor nearly
  always starts with the white space or page break after a sentence, and would name the section before.
- **The Section label of a Passage is the first line inside the fence of its excerpt**, in both channels; the
  section's start and end stay numbers of their own. The label is Book text, so
  [ADR-0010](0010-results-readable-in-both-channels.md) wants it fenced, which the catalog prototype did not do.
  A window of `calibre_read_book` has one section, and its label has a fence of its own.
- **`until` goes with the Cursor.** A section longer than one window is read in several, and the last one ends
  at `until`. It gives no Cursor, and says at which offset the Book goes on.

The Reader's sidebar keeps its own rule for a Book opened by page, the last section that starts on the page or
before it ([ADR-0054](0054-the-readers-handle-names-the-opened-place.md)).

### Weak results

- **The `low_confidence` rule is ported as is**: highest cosine below 0.78, or highest rerank score below 0.3
  (Round 2, Q13).
- **A weak result carries a hint with a stop rule, in both channels**: reformulate once, with other words or
  with `variants` in English; if it is weak again, say the Library does not cover it (Round 2, Q13).
- **When a query word matches nothing in the keyword half, the result shows the counts per word**
  (Round 2, Q13).

### In the catalog

- **`calibre_find_passages` is not always loaded** (Catalog prototype, Q2). Until the user has built the Index
  and downloaded the models, a loaded tool would take each request first and answer with an error. This is
  looked at again after the final comparison on the live library.
- **The descriptions point at each other by name** (Catalog prototype, Q3): both exact-word tools name
  `calibre_find_passages`, `calibre_read_book` names `calibre_list_figures`, and `calibre_find_passages` names
  `calibre_find_figures`.
- **The Toolset `semantic` holds `calibre_find_passages`, `calibre_find_figures` and
  `calibre_refresh_index`** (Catalog prototype, Q9).
- **Four tools go past the 1,500 characters of `outputSchema` instead of dropping fields** (Catalog
  prototype, Q7): `calibre_find_passages`, `calibre_find_figures`, `calibre_search_in_book` and
  `calibre_search_full_text`. Each exception, and each raise of `MAX_CATALOG_CHARS`, is a Deviation of the
  pull request that crosses the limit.

## Considered options

- **A `keywords[]` parameter** (`#638`). Rejected: a Query variant made of keywords covers it (Round 2, Q10).
- **No `variants[]`, and the agent writes `query` in English.** It found 11 of the 11 Ukrainian and Russian
  queries. Rejected: an English question would then have no Query variant, and keyword variants added hits
  on the judged queries that are not cross-lingual (Variants measurement).
- **Always loading the tool.** Measured on stub tools with Haiku in deferred mode: 37 and 38 right tools of
  41 when always loaded, 39 of 41 when not, a difference inside the noise. The mark would cost about 5,000
  characters in every session (Catalog prototype, Q2).
- **Related terms on a weak result.** Rejected: 20 s cold, and the evidence was a probe of 3 queries
  (Round 2, Q13).
- **The Section labels of a page of Passages as one fenced list**, one line per Passage. Rejected: the model
  would match lines to Passages by number, and a slip there cites the wrong chapter. The chosen form can only
  make it copy the label along with a quote.
- **Page breaks from `ebook-convert`**, by a search and replace on the page anchors of its intermediate HTML.
  It gave all 12 pages of a synthetic PDF with Calibre 7.6. Rejected: it rests on an internal detail of Calibre.
- **A hint that most hits are in one chapter** (`#630`). Waits until after parity: nobody counted how often
  hits cluster (Round 2, Q11).

## Not decided

- Which list names the Books that get a second rerank candidate when a call has `variants[]`.
- Whether the description also asks for a keyword variant of an English question. The gain was measured
  (Variants measurement), the decision asks only for the English variant of a question in another language.
- The error codes of a missing or stale Index, a Book not indexed, and missing models.

How a `within` becomes a set of Books is in
[Grilling round 5: Selection, the Books a call names by a Search expression](https://github.com/caelum29/calibre-mcp-next/issues/917), which
decided that it needs no ADR.
