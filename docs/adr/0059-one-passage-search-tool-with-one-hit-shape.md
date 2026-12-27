---
status: proposed
date: 2026-12-27
---

# One tool searches by meaning, and its hit is always a Passage with a locator

Refines [ADR-0008](0008-narrow-tools-for-host-tool-search.md) and
[ADR-0010](0010-results-readable-in-both-channels.md) for the Semantic slice. Written from the closed
tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 1: destination, journeys and ground rules](https://github.com/caelum29/calibre-mcp-next/issues/841), "Round 1" below;
- [Grilling round 2: what the agent sees](https://github.com/caelum29/calibre-mcp-next/issues/842), "Round 2";
- [Catalog prototype: names, descriptions and schemas of the new and changed tools](https://github.com/caelum29/calibre-mcp-next/issues/851), "Catalog prototype".

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

ADR-0008 splits a tool when a parameter changes the shape of its result. A missing date and chapter cost an
agent two calls per Passage, and it could not tell where the Passage's section ends (Round 1, Q2; Round 2, Q11).

## Decision

### The tool

- **`calibre_find_passages` is the one new tool for Passages**, beside `calibre_find_books`. It has no
  `scope`, `target` or `mode`: it always ranks by Hybrid ranking (Round 2, Q8 and Q10).
- **`calibre_search_full_text` and `calibre_search_in_book` stay the exact-word tools** and point to it for
  a search by meaning (Round 2, Q8).
- **Caption search is a tool of its own**, `calibre_find_figures`, because its hit has another shape
  (Round 2, Q8 and Q14; [ADR-0061](0061-figures-are-pointers-and-markers-live-only-in-the-indexs-view.md)).
- **`book_id` or `within`, a Search expression, sets the bounds.** One Book selected: the Passages are ranked
  inside it. Several: the best Passage of each Book. None: the result says so and points to
  `calibre_find_books` (Round 2, Q9).
- **`query` is the question, and it alone goes to the rerank. `variants[]`, at most 3, are Query variants**:
  they only widen the candidates of both halves. There is one rerank, over a pool of 30 (Round 2, Q10).
- **`limit` is 10 by default and at most 30, the rerank pool, with no Cursor**, since a list below the pool
  is not reranked (Catalog prototype, Q4).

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
- **Always loading the tool.** Measured on stub tools with Haiku in deferred mode: 37 and 38 right tools of
  41 when always loaded, 39 of 41 when not, a difference inside the noise. The mark would cost about 5,000
  characters in every session (Catalog prototype, Q2).
- **Related terms on a weak result.** Rejected: 20 s cold, and the evidence was a probe of 3 queries
  (Round 2, Q13).
- **A hint that most hits are in one chapter** (`#630`). Waits until after parity: nobody counted how often
  hits cluster (Round 2, Q11).

## Not decided

- **Whether `variants[]` stays.** The open ticket [Do `variants[]` recover the cross-lingual misses?](https://github.com/caelum29/calibre-mcp-next/issues/850)
  ends with Artem's yes or no.
- **What happens to _Semantic search adds no tools_ in
  [ADR-0024](0024-content-server-endpoints-map-to-task-tools.md)**, which makes search by meaning a `ranking`
  parameter of the two exact-word tools. It lets the Semantic slice split the tools in an ADR of its own
  when one result shape cannot be kept. Round 2, Q8 decides a separate tool and does not name that section.
- How a result of 30 Passages, or of whole Chunks inside one Book, stays under ADR-0010's 8K tokens with no
  Cursor. Round 2, Q11 counts 10 hits, at about 5K tokens.
- Which list names the Books that get a second rerank candidate when a call has `variants[]`.
- The error codes of a missing or stale Index, a Book not indexed, and missing models.

How a `within` becomes a set of Books is in
[Grilling round 5: Selection, the Books a call names by a Search expression](https://github.com/caelum29/calibre-mcp-next/issues/917), which
decided that it needs no ADR.
