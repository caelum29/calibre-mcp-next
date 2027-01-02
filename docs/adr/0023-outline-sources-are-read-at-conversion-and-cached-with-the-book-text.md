---
status: accepted
date: 2026-11-27
---

# Outline sources are read at conversion and cached with the Book text

Decided with Artem in the grilling of [#126](https://github.com/caelum29/calibre-mcp-next/issues/126)
and [#127](https://github.com/caelum29/calibre-mcp-next/issues/127). It extends the `TextCache` of
[ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md) and the local
extraction of [ADR-0004](0004-extract-book-text-locally.md).

Amended by [ADR-0063](0063-a-book-text-read-gets-its-limit-and-names-the-cause-of-a-failure.md): an outline
read cut short by the end of a refresh page fails the Book instead of being cached as "no Outline sources".

Amended by [ADR-0065](0065-the-outline-says-what-kind-of-text-a-chunk-is.md): the one Front matter rule
covers the Index too, and an Outline rules version says when an Outline would come out differently.

Amended by [ADR-0070](0070-a-book-text-is-identified-by-its-text-fingerprint.md): `BookText` also carries its
Text fingerprint, how it was made (the converter label among it) and the Book's `last_modified`, and the cache
file version covers the stored fields only: how the text comes out is the Text rules version's.

Amended by [ADR-0071](0071-the-book-text-cache-is-keyed-by-the-format-stamp.md): a text with no Outline sources
is converted again when its Format stamp changes, no longer when the Book's `last_modified` does.

## What went wrong

`calibre_get_book_outline` got the Book text through `BookTextSource`, then downloaded the same
Format file again to read its PDF outline (pdftohtml) or EPUB table of contents (zip parse). Every
outline call downloaded the file and ran the reader, even on a cache hit, and a cache miss downloaded
it twice.

## The decision

- **The Book text use-case reads the Outline sources** (GLOSSARY) of a PDF or EPUB right after it
  converts and normalises the text, while the file bytes are in hand, through the port
  `OutlineSourceReader`. It reads after normalisation because EPUB anchors are offsets into the
  normalised Book text.
- **They are stored in the same `TextCache` entry** as the text, under the same key. `BookText`
  carries `format`, `text` and `outlineSources`; the Offset map and the converter label stay in the
  cache entry. The outline use-case no longer downloads anything.
- **The read is eager.** The first conversion of a PDF for `calibre_read_book` or
  `calibre_search_in_book` also runs pdftohtml on one page, even if nobody asks for the Outline. That
  is cheap next to pdftotext on the whole book, and the Semantic slice's Index will need the sections
  too.
- **A reader that fails is not retried.** No pdftohtml, a timeout or a damaged zip caches the text
  with no Outline sources, and the Outline falls back to the chapter detector until the Book's
  `last_modified` changes or the entry is evicted. The text itself behaves the same way: the
  converter chosen at conversion stays.
- **A change to the entry's fields bumps the cache file version.** An entry of another version is a
  miss, a test pins the field set to the version, and eviction deletes files of other versions,
  which would otherwise sit outside the size budget forever.
- **One Outline source per Outline.** The sections' placement rule picks the source once, and the
  Front matter end comes from the same placed entries, never from a second detector pass (#127).

## Considered

- **Read lazily, on the first outline call, and add the sources to the entry.** Rejected: that call
  still downloads the file, and an entry gets a second writer with its own update path.
- **Let the `TextExtractor` return the sources with the raw text.** Rejected: EPUB anchors cannot be
  computed before normalisation.
- **Keep the Book text in the Book's Calibre data files** (the `data/` folder Calibre keeps beside a
  Book, which the Content Server serves under `/data-files/get`, `/upload` and `/remove`). It would
  survive a lost Data directory and be shared by every machine using the Library. Rejected for now:
  reading would write to the user's Library, which a disabled Write gate or a read-only Content Server
  user forbids; the Library would grow by megabytes per Book with no eviction, inside a folder people
  back up and sync; uploads are base64 inside JSON; and a normalisation change would leave stale files
  that only writes across the whole Library could clean. `TextCache` is a port, so a data-files
  adapter can be added later as an opt-in backend without changing this design.
