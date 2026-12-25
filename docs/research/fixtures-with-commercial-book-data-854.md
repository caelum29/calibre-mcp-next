# Ported fixtures that hold real book data

Status: research note, 2026-12-25, for [#854](https://github.com/caelum29/calibre-mcp-next/issues/854). It decides nothing.
Basis: the Old server `caelum29/calibre-mcp` at `origin/main` `dfe9a8e5`, and this repository at `origin/main` `a1bce948`.

## Question

Which fixture and test files of the Old server, that the port of semantic search, the Index, the retrieval
eval and figures would bring over, hold data taken from real commercial books (not public domain, not
self-authored) or from the owner's private library, what does each hold, and what should replace each one?

## Method

Read only through git objects, never the Old server's working tree:

```sh
git -C <old> ls-tree -r -l origin/main -- test scripts docs/dev
git -C <old> show origin/main:<path>
git -C <old> grep -nIP '(?i)book[ _#-]?[0-9]{2,4}|real|verbatim|live library|p\.? ?[0-9]+' origin/main -- test scripts
git -C <old> grep -nP '["'"'"'`][^"'"'"'`]{120,}' origin/main -- test   # long string literals
git -C <old> log origin/main -- <path>
git grep -n -E 'book-1075|BOOK_1075|book [0-9]{3}|live library' origin/main -- test src   # in next
```

Verdicts: **commercial** (the file or its test says the data was read from a book of the owner's library
or from a commercial publication), **private** (owner's judged set or library data that is not book text),
**public domain**, **self-authored**, **unclear**. "Commercial" rests on the source files' own header
comments and on the text's shape. No library book was opened, so no quotation was compared with its source.
Amounts are approximate. Books are named by library id only.

## Findings: what the four ports would bring over

| old path                                                                                                                                           | what it holds                                                                                                         | amount                                                | verdict    | evidence                                                                                                                        | used by                                                                           | proposed replacement                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `test/domain/structure/fixtures/book-1075-outline.json`                                                                                            | full PDF outline of book 1075: chapter and section titles with pages; the first entry is the book's title             | 314 entries, 348 lines, 26 k chars                    | commercial | header of `front-matter-625.test.ts`: real `pdftohtml -xml` read, copied verbatim; commit `08572772`                            | `front-matter-625.test.ts`; 7 of the titles also inline in `sections-695.test.ts` | synthetic outline of the same shape (title entry, named front matter as level-1 siblings, Part wrappers, 520 pages)                                          |
| `test/domain/figures/fixtures/layout/*.html` (11 files: ids 74, 110, 182 x2, 371, 403 x2, 836, 938, 1231, 1234)                                    | `pdftotext -bbox-layout` excerpts of single pages: captions, body text, diagram labels, word coordinates              | 441 words, about 2.8 k chars of text                  | commercial | header of `caption-layout.test.ts`: the fixtures are real pages                                                                 | `caption-layout.test.ts`                                                          | hand-written bbox XML with invented text, one file per geometry shape; or pages cut from Test library Books 12 to 14 where they show the shape (not checked) |
| `test/domain/figures/caption-layout.test.ts`                                                                                                       | expected captions and one page's text stream, inline                                                                  | about 10 captions                                     | commercial | same pages as the layout files                                                                                                  | itself                                                                            | follows the replaced layout files                                                                                                                            |
| `test/domain/figures/fixtures/caption-quirks-107.ts`                                                                                               | page snippets (EN and RU): captions, body sentences, a section heading                                                | 10 snippets, 180 lines, 7 k chars with comments       | commercial | header: real `pdftotext` snippets; each fixture names book id and page (175, 610, 503, 165, 45)                                 | `captions.test.ts`                                                                | invented snippets that keep each quirk (wrap, reference tail, private-use glyph, two-line label)                                                             |
| `test/domain/figures/fixtures/caption-quirks-107.md`                                                                                               | diagnosis note: quoted caption fragments, two book titles, per-book figure counts, a library-wide sweep with book ids | 202 lines, 15 k chars                                 | commercial | says each PDF was fetched from the owner's Content Server                                                                       | no code reads it; `captions.test.ts` cites it                                     | drop                                                                                                                                                         |
| `test/domain/figures/captions.test.ts`                                                                                                             | inline captions and page lines, including part of one book's figure index (book 1111) and a page of book 947          | a few dozen short lines                               | commercial | header: lines lifted from the library probe and the real-page fixtures                                                          | itself                                                                            | invented captions of the same styles                                                                                                                         |
| `test/domain/figures/markers.test.ts`                                                                                                              | caption lines in EPUB shapes; one verbatim two-part caption of book 777; a book 929 shape                             | about 920 chars for book 777, about 10 other lines    | commercial | comment "verbatim book-777 line"                                                                                                | itself                                                                            | invented caption with the same escapes and `<code>` debris                                                                                                   |
| `test/domain/figures/markers.test.ts`, `test/tools/build-index.handler.test.ts` (#428 block), `test/domain/figures/inventory.test.ts` (#422 block) | captions from a commercial periodical                                                                                 | one 4-line caption (repeated) and 3 one-line captions | commercial | `inventory.test.ts` comment names the periodical issue and pages                                                                | those files                                                                       | invented captions of the same shape (two-column wrap, `Fig. N.`)                                                                                             |
| `test/domain/figures/epub.test.ts`, `inventory.test.ts` (raster list), `caption-match-normalised-655.test.ts`                                      | markup and `pdfimages -list` shapes with a few captions and alt texts                                                 | under 10 short lines                                  | unclear    | headers say they mirror the library probe; one case names book 699; whether the strings are copied or invented is not stated    | those files                                                                       | invent the strings; keep the markup and numbers                                                                                                              |
| `test/domain/structure/matter-kind-722.test.ts`                                                                                                    | literal chunks of book 888: two index pages, the author biography, a body passage with code                           | 4 chunks, about 5.9 k chars                           | commercial | header: literal chunks of book 888                                                                                              | itself                                                                            | synthetic chunks of the same shapes (wrapped index entries, page-break sub-entries, biography, page cites)                                                   |
| `test/domain/normalise/epub-artefacts-560.test.ts`                                                                                                 | EPUB conversion samples: body sentences, code lines, an author line with a copyright sign                             | about 1.7 k chars                                     | commercial | header: samples from books 929, 146, 624, 715 of the live library; one holds a copyright line                                   | itself                                                                            | invented Markdown with the same artefacts                                                                                                                    |
| `test/tools/semantic-search.snippet-window.test.ts`                                                                                                | the title of book 38 and its author over several paragraphs of chunk text                                             | about 1.3 k chars                                     | unclear    | called a repro of book 38; the text reads as written for the test, but nothing says so. Comparing with the book would settle it | itself                                                                            | keep the text, replace title, author and id                                                                                                                  |
| `test/eval/judged/judged-store.test.ts` line 119 (also 128)                                                                                        | one query phrase in a query-set hash test                                                                             | 1 line                                                | private    | the review note named in #854 says it is from the private judged set; the set is gitignored, so this was not checked            | itself                                                                            | any invented phrase                                                                                                                                          |
| `test/eval/retrieval/live-relevance.json`                                                                                                          | relevant library book ids per golden query, with notes on which topics the library holds                              | 8.8 k chars                                           | private    | its own comment: real bookIds in the owner's library                                                                            | `run.ts --live`, `rrf-sweep.ts`                                                   | drop; next's live labels, if any, stay gitignored                                                                                                            |
| `test/eval/retrieval/reports/*-live.{json,md}` (12 pairs)                                                                                          | ranks, scores and library book ids from runs on the live index; corpus sizes                                          | about 0.2 MB                                          | private    | `"live": true` in the meta                                                                                                      | `rerank-floor.ts`, `rrf-sweep.ts` (by `thresholds.json`)                          | drop                                                                                                                                                         |
| `test/eval/retrieval/thresholds.json`, `*.acceptance.json` (2)                                                                                     | rules that refer to live-library runs: subset book ids, run directory names, corpus counts; no book text seen         | 3 files                                               | private    | their own comments                                                                                                              | `gate.ts`, `golden-set.ts` read `thresholds.json`                                 | port only the fixture-tier blocks; drop the acceptance files                                                                                                 |

## Outside these four ports

The Read slice has its own old fixtures; listed so nobody takes them for clean.

- `test/calibre/fixtures/annotations-notes-500/`: the owner's highlights, verbatim book text (at least the
  export file) and book titles. Not copied into next.
- `test/calibre/fixtures/fts-search.monomorphization.json`, `test/calibre/fts-http.test.ts`: real titles and
  authors of library books and short snippets. Not copied as files.
- `test/calibre/fts-highlight.test.ts`: already in next (below).

## Already in next

| next path                                                                                                                    | holds                                                               | verdict                  |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------ |
| `test/domain/outline/structure/fixtures/book-1075-outline.json`                                                              | same JSON as the old file                                           | commercial               |
| `test/domain/outline/book-outline.test.ts`, `structure/front-matter-625.test.ts`                                             | read that outline; chapter titles inline; the header names the book | commercial               |
| `test/domain/outline/structure/sections-695.test.ts`, `front-matter-625-chapter-like.test.ts`, `front-matter-titles.test.ts` | the book's title and a few of its outline titles inline             | commercial (titles only) |
| `test/domain/outline/structure/matter-kind-722.test.ts`                                                                      | the four literal chunks                                             | commercial               |
| `test/domain/book-text/epub-artefacts-560.test.ts`                                                                           | the conversion samples                                              | commercial               |
| `test/domain/full-text/fts-highlight.test.ts`                                                                                | four verbatim snippets of books 560 and 644, about 1.7 k chars      | commercial               |

So a replacement is needed in next now, not only at port time. It changes assertions that are on `main`
(a Deviation by `AGENTS.md`), and replacing a file does not remove the text from the public history.

## Clean groups

- `test/eval/retrieval/corpus/101` to `132`: self-authored (`corpus.json` comment, commit `57ce065b` and
  later). Skimmed by their openings; 116 and 117 are praise and copyright pages written for the eval, with
  invented names.
- `corpus/133`, `134`: two stories by Kotsiubynsky (died 1913), public domain, sources in `corpus.json`.
- `corpus/figures/*.json`: synthetic inventories (`corpus.json` comment).
- `queries.json`: queries over that corpus. `hash-baseline.json` and the non-live reports: ranks and scores
  over fixture ids.
- `test/eval/judged/fixtures/blind-run/`: query, hit, reason and title strings are placeholders ("synthetic",
  "Book N"). The book ids and character ranges look like real library ones.
- `test/semantic/`: invented sentences. The language-routing samples say "not from any book".
- `test/domain/structure/`: `matter-kind-605*`, `chapters`, `front-matter`, `epub-toc`, `pdf-outline` use
  invented text. Their comments say the shapes follow real books; `front-matter-titles` holds one real title
  inside a "Praise for" heading.
- `test/domain/figures/band.test.ts`: invented coordinates and single words.
- `test/calibre/epub-toc.test.ts`: two chapter openings of a public-domain novel (Melville).
- Many `test/tools/` files use real book titles and authors as sample metadata, with no book text.

## Limits

- Not verified: that any quoted passage matches its book; the licence of each library book named by id;
  the private origin of the judged-store phrase.
- `test/tools/` and `test/app/` were swept by search patterns and long literals, not read in full. A short
  copied string under the thresholds could be missed.
- `test/domain/distill/`, `curation/`, `enrich/` and the widget snapshots were not audited: no port named
  here brings them.
- `docs/dev/` is gitignored in the Old server, so no committed eval file lives there.
