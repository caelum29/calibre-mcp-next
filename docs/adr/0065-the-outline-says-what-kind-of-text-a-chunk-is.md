---
status: accepted
date: 2026-12-31
---

# The Outline says what kind of text a Chunk is, by its one Front matter rule

Decided with Artem on 2026-12-31, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/980).

Amends [ADR-0023](0023-outline-sources-are-read-at-conversion-and-cached-with-the-book-text.md): its rule "One
Outline source per Outline" covers the Index too, and the rules behind an Outline get a version. Amends
[ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): what the Index
remembers per Book, and what a run does again. Matter kind and Outline rules version are GLOSSARY terms.

The Index gives each Chunk a Matter kind, and a search ranks body text first. The ported `matterKinds` finds
where the Front matter ends by a second detector pass, `frontMatterEnd`, against ADR-0023. That pass refuses a
PDF outline with more than 150 chapters or more than one per two pages, and the Outline does not. On a PDF of 90
pages with a bookmark on each, the Outline marks the cover and the contents page as Front matter, and
`matterKinds` calls them body text.

## Decision

- **The Outline's rule is the only one, from the first version of the Index.** A Chunk is Front matter when at
  least half of it lies before the Front matter end of the Outline, the same test that marks a section. A Book
  without an Outline has no Front matter. The second pass, `frontMatterEnd`, is deleted.
- **The book's index and its bibliography are known by any title on the way down to the Chunk's section**, not
  by the chapter's title alone. "Back matter › Index › A" is an index too. The other signs, the wording of the
  Chunk and how far into the Book it stands, are ported as they are.
- **The Matter kind belongs to the Outline group.** It follows from the sections and the words, not from vectors.
  The Index asks once per Book: it hands over the value that also answers the Place of an offset
  ([ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md#the-place-of-an-offset)) and all Chunks, and
  gets the kind of each. That value gains one number, the Front matter end.
- **A section has no Matter kind of its own.** The Old server stored one and no result used it, so
  `withMatterKinds` is deleted too.
- **An Outline rules version says when the server would make another Outline or other Matter kinds from the same
  file and Book text.** It is one constant in the Outline group. The Text rules version covers the text only.
- **The Index stores the Outline rules version per Book, from day one**, since its first version has no schema
  migrations. When only this version differs, a run makes the Book's sections and Matter kinds again and keeps
  its Chunks and vectors.

## Parity

The decision needs no exception to
[ADR-0057](0057-parity-is-the-old-servers-three-tiers-checked-on-ranked-lists.md). No Book of the retrieval
fixture has a PDF outline or an EPUB table of contents. Measured on 2026-12-31 in a copy of the Old server at
`dfe9a8e5`:

- with the Outline's rule in place of the second pass, 0 of the 339 lists of the hash tier change;
- the model tiers were not run. They use the same Books, and none of 325 pieces of those texts gets another kind;
- with every Chunk called body text, 59 of the 339 lists change, so the gate does see Matter kinds.

It follows that the gate cannot check this rule on a Book with a PDF outline or a table of contents. Tests of the
Outline group have to.

## Considered options

- **The ported second pass until parity is reached.** Rejected: parity cannot tell the two rules apart, and a
  search would rank a contents page as body text that the Outline marks as Front matter.
- **Front matter from the heading rules alone in a Book without an Outline**, as the ported pass does. Rejected:
  an Outline without sections claims no Front matter (#127), and the two would disagree again.
- **The Matter kind in the Index group.** Rejected: that group would need the Outline's title lists and its
  Front matter test.
- **No version for the Outline rules.** Rejected: stored sections and kinds would grow stale unnoticed, and the
  only cure would be a full build, which took the Old server 7 h 48 min.
