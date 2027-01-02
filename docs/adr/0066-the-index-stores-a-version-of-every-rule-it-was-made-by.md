---
status: proposed
date: 2027-01-02
---

# The Index stores a version of every rule it was made by, and a run repairs only what that rule made

Decided with Artem on 2027-01-02, on [the pull request of this ADR](https://github.com/caelum29/calibre-mcp-next/pull/PRNUM),
after an audit of the plan for the Semantic slice. The Q1 below is a decision of
[Grilling round 4](https://github.com/caelum29/calibre-mcp-next/issues/913).

Amends [ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): which versions a
Book has in the Index, what a run does when one differs, which Books count as outdated, and a way to make some Books
again. Keeps its "no schema migrations". Keeps what
[ADR-0065](0065-the-outline-says-what-kind-of-text-a-chunk-is.md) says of the Outline rules version. Figure rules
version and Chunk rules version are GLOSSARY terms.

ADR-0060 keeps a second full build away by storing early what later features need. Its schema could not tell that a
Book's Captions, Figure markers or Chunks came from older rules, and nothing made one Book again. So a later fix of a
Caption rule would have meant deleting the Index and a build of 7 to 18 hours.

## Decision

- **The Index stores two more versions per Book, from day one.**
  - The **Figure rules version** covers the Figure inventory, its Captions, the placement of markers, and what fills a
    Figure's `context`. It is one constant beside the Figure rules. The Book text cache keeps it with each cached
    inventory and reads an inventory of another version again.
  - The **Chunk rules version** covers how Chunks are cut and which text is embedded: the title and authors before a
    Chunk, and the recipe of the metadata text.
- **A test pins each version to the results of its rules**, as for the Text rules version: changed results without a new
  version fail.
- **Every stored version has a repair, and the repair makes again only what the rule made:**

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
  the Book again whole. Embedding costs about nine times as much as reading the text, and a fix for one kind of file
  raises the version for every Book.
- **A Book is outdated when any stored version is not the server's.** The coverage counts it so, in `calibre_status` and
  in a search. Only another Text rules version makes a Passage say that its offset may have moved.
- **`index build --within <expression> --again` makes the Books of a Selection again whole**, also those whose stamps
  and versions match and those that failed. `--again` without `--within` is refused. To make the whole Library again the
  user deletes the Index file, as before. The Book text comes from the cache when it is there. A run that was stopped
  starts from its first Book when it is given the flag again.

## Considered options

- **Every such change is a full build**, with the Caption fixes moved before the first one. Rejected: it only helps the
  fixes known today, and each later one costs hours.
- **Migrations that only add a column.** Rejected: with the versions stored they are not needed, and the Old server mixed
  three versioning mechanisms.
- **Any changed stamp or version embeds the Book again.** Rejected: a fix for a TXT that is not UTF-8 would embed every
  Book of every Library.
- **One version for all rules of the Index.** Rejected: a changed stem would embed the Library again.
- **Outdated by the Text rules version only**, as ADR-0060 had it. Rejected: a Book with old Captions or old stems would
  show as up to date.
