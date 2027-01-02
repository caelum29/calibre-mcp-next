---
status: accepted
date: 2027-01-02
---

# A Book text is identified by its Text fingerprint, and the Text rules version says when it would differ

Decided with Artem on 2026-12-27, in [Grilling round 4](https://github.com/caelum29/calibre-mcp-next/issues/913)
(Q1 to Q5, Q7, Q9, Q10, Q12); the fourth cause of the Text rules version on 2026-12-30. Written with
[#914](https://github.com/caelum29/calibre-mcp-next/issues/914), which builds it.

Amends [ADR-0023](0023-outline-sources-are-read-at-conversion-and-cached-with-the-book-text.md): `BookText`
carries more than `format`, `text` and `outlineSources`, the converter label leaves the cache with it, and the
cache file version covers the stored fields only.

Amended by [ADR-0071](0071-the-book-text-cache-is-keyed-by-the-format-stamp.md): what a Book text is made from is
the Format stamp, and the Book's `last_modified` only for a Format without one.

## Context

The Index has to store which Book text it was built from and tell whether the server would still make that
text. Nothing said either: the one version was private to the file cache and stood for its fields and for
the normalisation together. The Old server compared `last_modified` and then cut every stored chunk again
from a new extraction.

## Decision

- **A Book text is identified by its Text fingerprint**: the SHA-256 of the normalised text of one Format of
  one Book. The same fingerprint means the same text, so the same offsets. It covers the text only, not the
  Outline sources. It is computed once, at conversion, and stored in the cache entry.
- **The Text rules version says when the server would make another text.** It is one constant in the domain,
  and exactly four things change it: the normalisation rules, the rule sets chosen per converter, the
  converters' command-line options, and how the bytes of a TXT are decoded. The Format preference order and
  the text-layer check do not: they decide which text is taken, not how it comes out.
- **Tests pin it.** A golden test normalises committed samples and fails when the output changes while the
  version did not; the text extractor's test pins the arguments of each run and the decoding of a TXT.
- **A Book text carries** how it was made (Text rules version, converter label, the converter binary's
  version) and what from (the Book's `last_modified`). The Offset map stays in the cache.
- **The converter binary's version is a record only.** Nothing is converted again because it changed: a text
  that really differs shows in its fingerprint the next time that Book is converted. A binary that gives no
  version is recorded as `unknown`.
- **The text cache misses an entry of another Text rules version.** The cache file has a version of its own,
  for its fields.

What the Index does with the fingerprint is not decided here:
[ADR-0066](0066-the-index-stores-a-version-of-every-rule-it-was-made-by.md), where a Book whose text came out
the same is not embedded again. The read Cursor keeps naming its text by length.

## Considered options

- **The converter binary's version as a condition** of the cache or the Index. Rejected: an update of Calibre
  or poppler would convert and embed every Library again, also when no text changed.
- **The Outline sources inside the fingerprint.** Rejected: a file with other bookmarks and the same text keeps
  every offset.
- **A 32-bit checksum**, as the Cursor has. Rejected: two texts of a large Library could share it, and the
  Index would keep the Chunks of the other one.
