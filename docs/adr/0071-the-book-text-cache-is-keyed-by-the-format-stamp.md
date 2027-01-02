---
status: accepted
date: 2027-01-02
---

# The Book text cache is keyed by the Format stamp, not the Book's `last_modified`

Decided with Artem on 2026-12-27, in [Grilling round 4](https://github.com/caelum29/calibre-mcp-next/issues/913)
(Q6, Q8, Q12). Written with [#915](https://github.com/caelum29/calibre-mcp-next/issues/915), which builds it.

Amends [ADR-0019](0019-use-cases-compose-through-ports-and-modules-follow-slices.md), on the key of the `TextCache`,
[ADR-0023](0023-outline-sources-are-read-at-conversion-and-cached-with-the-book-text.md), on when a text with no
Outline sources is converted again, and
[ADR-0070](0070-a-book-text-is-identified-by-its-text-fingerprint.md), on what a Book text says it was made from.

## Context

Calibre moves a Book's `last_modified` on every metadata edit, so a tag edit made the next read download and convert
the Format again, though its text was the same. An Index refresh after a bulk edit of 300 Books would have converted
all 300 before their Text fingerprints could say "same text".

Measured on copies of the Test library, with Calibre 9.21 on 2026-12-27 and 9.22 on 2027-01-02
([the table per Format](../test-library.md#converted-text-after-a-metadata-edit)):

| Change                                | `last_modified`        | `size` and `mtime` of the Format  | Converted text |
| ------------------------------------- | ---------------------- | --------------------------------- | -------------- |
| any metadata edit, the cover included | changes                | same                              | same           |
| the same file uploaded again          | changes                | `mtime` changes                   | same           |
| `embed_metadata`                      | same                   | `size` changes, `mtime` stays old | not measured   |
| a file changed outside Calibre        | same                   | same until the server restarts    | not measured   |
| a restart of the Content Server       | loses its microseconds | same                              | same           |

The converted text was the same for every Format the server converts.

## Decision

- **The Format stamp is the size and `mtime` of one Format file, as Calibre reports them** in `format_metadata`. The
  `mtime` is an opaque string, compared as Calibre sent it and never parsed.
- **The cache key is Library ID, book id, Format and what the text is made from**: the Format stamp, or the Book's
  `last_modified` for a Format Calibre gives no size or no `mtime` for. The two kinds never compare equal. A Book text
  carries the same value.
- **One domain function decides it from a Book's record**, `chooseFormat`: the chosen Format and what its text is made
  from. It takes the record of one Book or the one in a list of many, so the Index refresh can ask about a page of Books
  without a download.
- **No Format is kept on `last_modified` by name**: the probe found none whose text changes with the metadata.
- **The cache file version goes up**, though the fields in the file stay: no file under an old key is asked for again,
  and eviction deletes the files of another version. Each cached Book text is converted once more.

## Consequences

Accepted:

- A file rewritten by `embed_metadata` to the same size, or changed outside Calibre, is not noticed until the Content
  Server restarts.
- An identical upload costs one more conversion.
- Not probed: edits in the Calibre GUI (Polish, the editor), a remote Library, and the plain-text retry of
  `ebook-convert`.

The Reader keeps the `ETag` of the served file as its version: it draws the served bytes, which a metadata edit changes.
