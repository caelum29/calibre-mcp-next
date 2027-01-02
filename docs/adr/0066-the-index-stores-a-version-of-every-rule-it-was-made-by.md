---
status: accepted
date: 2027-01-02
---

# The Index stores a version of every rule it was made by, and a run repairs only what that rule made

Decided with Artem on 2027-01-02, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/1009),
after an audit of the plan for the Semantic slice. The Q1 and Q5 below are decisions of
[Grilling round 4](https://github.com/caelum29/calibre-mcp-next/issues/913), and so is the word "Text fingerprint": the hash of a
normalised Book text. It enters the glossary with the ticket that builds it.

Amends [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): which versions a
Book has in the Index, what a run does when one differs, what a metadata edit embeds, which Books count as outdated,
and a way to make some Books again. Keeps its "no schema migrations". Keeps what
[ADR-0065](0065-the-outline-says-what-kind-of-text-a-chunk-is.md) says of the Outline rules version. Figure rules
version and Chunk rules version are GLOSSARY terms.

ADR-0060 keeps a second full build away by storing early what later features need. Its schema could not tell that a
Book's Captions, Figure markers or Chunks came from older rules, and nothing made one Book again. So a later fix of a
Caption rule would have meant deleting the Index and a build of hours (the last one of the Old server took 7 h 48 min).

## Decision

- **The Index stores two more versions per Book, from day one.**
  - The **Figure rules version** covers the Figure inventory, its Captions, the placement of markers, and what fills a
    Figure's `context`. It is one constant beside the Figure rules. The Book text cache keeps it with each cached
    inventory and reads an inventory of another version again.
  - The **Chunk rules version** covers how Chunks are cut and which text is embedded: the title and authors before a
    Chunk, and the recipe of the metadata text.
- **The Index also stores per Book which version of the model library made its vectors**: the versions of
  `@huggingface/transformers` and of ONNX Runtime. An update of either can move the vectors a little while the model stays
  the same, as ONNX Runtime 1.30 did in the Old server, and an Index cannot learn afterwards what made the vectors it
  holds.
  - It is a record, not the version of a rule: when it differs, no run embeds anything for it, the Book is not outdated
    and the Index is not `index_incompatible`. Whoever updates the library decides what to make again.
  - A run that embeds only part of a Book leaves it as it was, so a Book keeps the oldest version among its Chunks.
- **A test pins each rules version to the results of its rules**, as for the Text rules version: changed results without a new
  version fail.
- **Every version of a rule has a repair, and the repair makes again only what the rule made:**

  | What differs                               | What a run does                                                                    | What it embeds               |
  | ------------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------- |
  | Format stamp or Text rules version         | reads the Book text again, then compares the Text fingerprints: see the next point | the whole Book, or nothing   |
  | Chunk rules version                        | makes the Chunks and the metadata text again                                       | all of them                  |
  | Figure rules version                       | makes the Figure rows again, places the markers and cuts the Chunks again          | only texts that came out new |
  | Outline rules version                      | makes the sections and Matter kinds again (ADR-0065)                               | nothing                      |
  | stem version                               | makes the stems again from the stored text                                         | nothing                      |
  | version of the MinHash or the text quality | makes that value again                                                             | nothing                      |
  | `last_modified` alone                      | makes title, authors, year, their stems and the metadata text again                | the metadata text            |

- **A Book whose text came out the same is left alone** (Q1). When the Book text read again has the Text fingerprint the
  Index holds, the run writes the new Format stamp and Text rules version and embeds nothing. Another fingerprint makes
  the Book again whole. Embedding costs several times as much as reading the text (15,118 s against 2,272 s in
  one build of the Old server), and a fix for one kind of file
  raises the version for every Book.
  - Accepted, as Q5 accepted it for bookmarks: a file replaced by one with the same text and other bookmarks or images
    keeps its old sections and Figures until the Book is made again.
- **A metadata edit embeds the metadata text and no Chunk.** ADR-0060 says it embeds nothing; the metadata text is one
  short text per Book and would answer for the old title. The Chunks keep the vectors made with the title and authors
  they had, until the Book is made again.
- **A Book is outdated when the stored version of any rule is not the server's.** The coverage counts it so, in `calibre_status` and
  in a search. Only another Text rules version makes a Passage say that its offset may have moved.
- **`index build --within <expression> --again` makes the Books of a Selection again whole**, also those whose stamps
  and versions match and those that failed. `--again` without `--within` is refused. To make the whole Library again the
  user deletes the Index file, as before. The Book text comes from the cache when it is there. A run that was stopped
  starts from its first Book when it is given the flag again.

## Considered options

- **Every such change is a full build**, with the Caption fixes done before the first one. That order stands
  (ADR-0058), but alone it only helps the fixes known today, and each later one would cost hours.
- **Migrations that only add a column.** Rejected: with the versions stored they are not needed.
- **A changed model library makes a Book outdated.** Rejected: a patch release would embed every Library again, also
  when it moves no vector.
- **Any changed stamp or version embeds the Book again.** Rejected: a fix for a TXT that is not UTF-8 would embed every
  Book of every Library.
- **One version for all rules of the Index.** Rejected: a changed stem would embed the Library again.
- **Outdated by the Text rules version only**, as ADR-0060 had it. Rejected: a Book with old Captions or old stems would
  show as up to date.
