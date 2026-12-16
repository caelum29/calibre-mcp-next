---
status: accepted
date: 2026-12-16
---

# A Book line shows the Fields the agent asks for through `include`

Decided with Artem on 2026-12-16, grilling
[#479](https://github.com/caelum29/calibre-mcp-next/issues/479) (rounds 1 to 3).

Amends [ADR-0010](0010-results-readable-in-both-channels.md), which says the detail parameter of a Read
tool is "a per-tool `include` list over a closed enum of named groups" and is added only when the eval
asks for more. The eval did ask: the detail cases of
[#660](https://github.com/caelum29/calibre-mcp-next/issues/660) (three Haiku runs) took 3.1 to 3.4 calls per
question about a Field of several Books, one `calibre_find_books` and one `calibre_get_book` per Book, and
`calibre_get_book` made 68% to 78% of the characters. The one cheap case worked because `sort` already
shows the sorted Field on each Book line. A Book's Fields cost no further request: the Book summaries
read already holds series, rating, published, publisher, tags, languages and the custom columns.

Everything else in ADR-0010's detail rule stands: a Field not asked for is absent from
`structuredContent`, the result says what it left out and how to get it, and a Cursor carries the choice
so page 2 matches page 1. One part changes, the shape.

## Decision

- **`calibre_find_books` takes `include`, a list of Calibre lookup names** separated by commas, as `sort`
  writes them, not a closed enum of groups: custom columns differ in every Library, and the Fields a
  [Book line](../../GLOSSARY.md) can show are the Fields a page can be sorted by. At most 3. Allowed:
  `series`, `rating`, `pubdate`, `timestamp`, `last_modified`, `publisher`, `tags`, `languages`, a custom
  column that is not long text, and `comments`. Not allowed: identifiers, formats, size, cover. An
  unknown name is `invalid_input` listing the valid ones, a long-text custom column is `invalid_input`
  pointing to `calibre_get_book`, `title` and `authors` are ignored (the line has them), and `limit 0`
  ignores the list.
- **A Book line without `include` stays as it is.** One fixed line in the text of a page with two or more
  Books names the parameter. It is not in `structuredContent`, where the parameter's description is read
  instead; the channel-parity table lists it as the one exception, a deliberate departure from "both
  channels" in ADR-0010.
- **Shape.** The text appends each Field to the line in the order the agent named them, labelled with its
  lookup name (`— rating 4 — tags python, sql`), a missing value in the words a sort key uses (`not rated`,
  `no series`, `no date`, `no value`). `structuredContent` gives each Book `fields`, an object of lookup
  name to the same string, absent when `include` is not given. A Field named in both `sort` and `include`
  shows once, labelled, in the `include` place; `sort_key` keeps its value. Each value is cut at 100
  characters, as a sort key is, so a page of 50 stays inside the result budget.
- **`comments` in `include` shows an excerpt.** The plain text of the stored HTML
  ([ADR-0049](0049-comments-are-read-and-written-as-sanitised-html-in-one-parameter.md)), whitespace
  collapsed to single spaces, its first `comments_chars` characters and `…`. `comments_chars` is a
  number from 20 to 1,000, default 150, an argument of `calibre_find_books` that only applies with `comments`
  in `include`; `limit × comments_chars` is at most 10,000, else `invalid_input` says to lower one of them.
  Comments are Book text, so all excerpts of a page sit in one Untrusted fence block under the list, a
  line `Book 8: excerpt` for each Book, and `fields.comments` carries the same value under the same
  nonce ([ADR-0010](0010-results-readable-in-both-channels.md), as the Outline titles do). It counts as one of the 3 Fields.
- **The Cursor** carries `include` in its parsed form (lower case, no duplicates, no `title` or `authors`)
  and `comments_chars`. A call that repeats another `include` or `comments_chars` with a Cursor is refused
  as another search, as for `query` and `sort`; omitted, it takes the Cursor's. A Cursor issued before
  this change continues without them.
- **Not built:** a template for the line (`format`), identifiers or formats in the line, a detail
  parameter for any other tool. Each waits for an eval case that needs it.
- **Proof.** The ticket that builds it runs the detail cases of the query-accuracy eval three times on
  Haiku. The cases whose Fields the line shows must take 2 calls or fewer on average, with no more
  characters than the baseline of #660 and no lower accuracy; a miss is a Deviation for Artem to decide.
