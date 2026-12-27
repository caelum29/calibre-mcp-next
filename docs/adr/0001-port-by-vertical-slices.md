---
status: accepted
date: 2026-11-25
---

# Port the old server in three vertical slices, use-cases first

Amended by [ADR-0041](0041-curation-tools-propose-and-metadata-lookup-goes-through-calibre.md):
metadata checks and lookup, duplicates and Bundles form a fourth Slice, Curation.
Amended by [ADR-0044](0044-saved-searches-and-virtual-libraries-replace-bundles.md): Bundles are not
ported; Curation writes Saved searches and Virtual libraries instead.
Amended by [ADR-0058](0058-figures-are-a-slice-of-their-own-in-two-parts.md) (proposed): figures are a Slice
of their own, not work for after the three Slices.

The old server's main problem is its core architecture, not its tool surface: the read paths
(search, reading a book, figures, annotations) live in large tool modules with no use-case behind
them, which is why tools grew `mode`/`scope`/`target` parameters. So the rewrite builds use-cases in
`src/app/` first and keeps tools as thin adapters over them, and it ports in three slices, each usable
on its own: **Read** (libraries, find books, book details, Calibre full-text search over the Library,
read a book with a Cursor, search inside a Book over our own Book text, no Index of ours), then
**Write** ([ADR-0002](0002-writes-over-content-server-http.md),
[ADR-0003](0003-confirm-destructive-writes-with-the-human.md)), then **Semantic search**
([ADR-0005](0005-port-semantic-search-behind-the-eval-gate.md)). Bundles, figures, duplicates and
metadata enrichment come after the three slices; so do widgets, except the cover board and the book
card, which come with search in the Read slice ([ADR-0012](0012-widgets-resolve-handles-not-caches.md)). Artem keeps the old server in use until the
Semantic slice lands.

The Read slice has two text searches, split by scope. Calibre full-text search answers which Books in
a Library match, with their ids and snippets; it has no location below the Book (`GLOSSARY.md`).
Search inside one Book runs over the Book text this server extracts ([ADR-0004](0004-extract-book-text-locally.md)),
so each Passage carries an offset into the same text `calibre_read_book` returns, and it works on a
Library whose Calibre full-text index is off or unfinished.

## What is ported, rewritten or dropped

- **Ported with small changes:** the old `src/domain/` (book structure and outline, figures, curation,
  text normalisation, enrichment, the book model) and `src/semantic/`, with their tests. Domain code
  must lose its `node:` imports (the old `index-steers.ts` imports `node:path`).
- **Rewritten:** `src/app/` (use-cases, now also for every read path) and every tool.
- **Dropped:** `domain/distill/` (the legal gate for book-to-skill distillation, a separate product),
  the `calibredb` output parsers, and the PyMuPDF bridge ([ADR-0004](0004-extract-book-text-locally.md)).

## Old issues

The old repository is frozen: critical fixes only, no new features. Its open issues are not migrated
in bulk. When a module is ported, its open issues are read as a checklist and each one is fixed in the
port, re-filed here, or left behind; each Slice has one tracking issue that links them. When 1.0 ships
([ADR-0006](0006-next-becomes-calibre-mcp-1-0.md)), the old issues that are done or re-filed are closed
with a link here.

One old issue is fixed from the start: old #643 (Book text can forge the Untrusted fence and step
outside it) is fixed in the Read slice, because that slice is the first to return Book text.

## Tool surface

The tool surface was decided after the tools research in `caelum29/claude-code-mastery-v3`, in
[ADR-0008](0008-narrow-tools-for-host-tool-search.md) to [ADR-0013](0013-operating-guidance-has-one-owner-per-fact.md).
Each Slice settles the tools it builds, and its tracking issue lists them: Read in
[#14](https://github.com/caelum29/calibre-mcp-next/issues/14), Write in
[#30](https://github.com/caelum29/calibre-mcp-next/issues/30).
