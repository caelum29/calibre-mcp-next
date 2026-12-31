---
status: accepted
date: 2026-12-27
---

# Figures are pointers with self-contained handles, and markers live only in the Index's view of the text

Amended by [ADR-0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md): there are no Toolsets, so
its tools are always listed.

Decided with Artem on 2026-12-27, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/942).

Written from the closed tickets of [the map of the port](https://github.com/caelum29/calibre-mcp-next/issues/840):

- [Grilling round 2: what the agent sees](https://github.com/caelum29/calibre-mcp-next/issues/842), "Round 2" below;
- [Grilling round 3: Index, markers, ranking order and delivery](https://github.com/caelum29/calibre-mcp-next/issues/843), "Round 3";
- [Does the Baseline survive figures kept as a side list?](https://github.com/caelum29/calibre-mcp-next/issues/846), "Side list";
- [Claude Desktop hand check: image results with structuredContent and outputSchema](https://github.com/caelum29/calibre-mcp-next/issues/852), "Desktop check";
- [Catalog prototype: names, descriptions and schemas of the new and changed tools](https://github.com/caelum29/calibre-mcp-next/issues/851), "Catalog prototype";
- [Figures golden set: which figures and what pass bar](https://github.com/caelum29/calibre-mcp-next/issues/853), "Golden set".

A number in code font (`#654`) is an issue of the Old server, left unlinked on purpose.

The Old server writes a marker with the Caption's words into the Book text at each Figure. That puts Captions
into ranking, but it shifts the offsets of every Book with figures, and the marker names no Format.

## Decision

### Markers

- **Figure markers exist only in the text the Index sees**, with an offset map back to the Book text. Book
  text, which `calibre_read_book` returns and which Cursors and the Reader point into, stays clean
  (Round 3, Q18).

### Pointers, never pixels

- **A search never returns images.** It returns pointers to Figures (Round 2, Q14). Images in search are
  looked at again when Caption hit@1 reaches 60% on the figure queries of the retrieval eval (Round 2, Q14,
  corrected by Golden set, Q1).
- **A handle is self-contained**: it names the Book, the Format and the Figure's index (Round 2, Q14).
- **`calibre_find_figures` searches Captions.** It takes `query`, `variants[]` and `within` or `book_id`. A hit
  is the Caption, the Figure label, the Book, the page or section, the context and the handle (Round 2, Q14).
  `limit` is 10 by default and at most 30, with no Cursor (Catalog prototype, Q4).
- **Passage hits and `calibre_read_book` windows list the Figures of their span with handles** (Round 2, Q14).

### Listing and fetching

- **Two tools, since the result shapes differ** (Round 2, Q15). `calibre_list_figures` lists one Book's Figures
  a page at a time; it narrows to a section by the section's `start` and `end` offsets, not by its title
  (Catalog prototype, Q5), with a `limit` of 30 by default and at most 100, and a Cursor (Q4). `calibre_get_figures` returns images, at most 3 a call.
- **`calibre_get_figures` names them in one of three ways**: `handles`; `book_id` with `labels`; `book_id` with
  `pages`, which renders whole PDF pages, for a table or a page with no Caption (Round 2, Q15;
  Catalog prototype, Q5).
- **Both declare `outputSchema` and send `structuredContent`** (Round 2, Q15). An image result carries every
  Caption, Figure label, Untrusted fence and next step in both channels: the chat of the Claude app on the Mac
  reads the text, and Claude Code reads `structuredContent` (Desktop check).
- **Each image is named by an explicit label in both channels, never by its order** (Round 2, Q15). The chat
  moved an image to the front of its result (Desktop check).
- **Both tools are in the Toolset `figures`** (Catalog prototype, Q9).

## Considered options

- **Markers in the Book text, as in the Old server.** The Baseline is reproduced exactly. Rejected: 68% of the
  live library's Books get shifted offsets, and the marker still names no Format (Round 3, Q18).
- **A side list, with no marker text anywhere.** Rejected: on the hash tier 129 of 339 lists change and two
  Hit@1 are lost (Side list).
- **Images in search results.** Rejected: three images cost 3 to 5K tokens before the agent knows which one it
  wants (`#83`), and on the 5 judged live figure queries hit@1 is 20% (Round 2, Q14).

## Consequences

- That the chosen way reproduces the Baseline exactly is an inference, not a measurement. The first port
  ticket proves it on the gate (Round 3, Q18).
- Embeddings without markers are an experiment for after parity: 11.1% of the chunks of the Old server's
  largest library hold a marker, so it costs a partial re-embedding (Round 3, Q18).

## Not decided

- The handle's format, and how a Figure label is normalised beyond "3-2", "Fig. 3.2" and "Рис. 3.2", which name
  one Figure (Catalog prototype, Q5).
- The size and limits of a page render.
- Several images in one result, large images and PNG were not checked in the Claude app (Desktop check).
