---
status: accepted
date: 2026-12-06
---

# calibre_find_books sorts by Calibre Field names, as its query does

Decided with Artem on 2026-12-06, grilling
[#384](https://github.com/caelum29/calibre-mcp-next/issues/384#issuecomment-7461909245) (Q1–Q4,
Q7–Q9, Q13–Q14), built in [#392](https://github.com/caelum29/calibre-mcp-next/issues/392).

Reverses the note in #384's body, "port the idea, not the shape: one sort enum of intents". The old
`calibre_search` took Calibre's sort names plus a separate `sortOrder`; #179 then gave
`calibre_find_books` an enum of intents (`title`, `newest`). Every new intent ("newest published",
"best rated") would have been one more enum value, one more description sentence and one more
`sort === …` check, and custom columns could never sort. The model already writes Calibre lookup names
in `query` of the same tool.

## Decision

- **`sort` is one string of Calibre lookup names**, as `query` writes them (`pubdate`, `rating`,
  `series`, `#read`), comma-separated, a leading `-` for descending, at most 3: `"-pubdate"`,
  `"series,-rating"`, `"#shelf,title"`. Not an array of objects: clients coerce those badly (`-32602`).
- **`title` and `newest` stay as shortcuts**, with their #179 meaning, so their Cursors still continue.
  No synonyms of our own (`published`, `added`): one name per concept (ADR-0008).
- **No field-metadata read.** Calibre says which Fields exist: its 404 `"<x> is not a valid sort
  field"` becomes `invalid_input`, whose text lists the standard Fields and says a custom column is
  written `#name`, as `calibre_list_libraries` lists them. A malformed `sort` (an empty Field, more
  than 3) is `invalid_input` before any request.
- **A Book with no value stays where Calibre puts it** (an undated one as year 101, an unrated one as
  0 stars) and shows the display table's words for no value (`no date`, `not rated`). Nothing is
  excluded, so `total` is the same in every Sort.
- **Ties are listed by title**: the adapter appends `,title` when the Sort does not name it, since
  Calibre alone keeps ties in id order. `newest` keeps its #179 request, without it.
- **The Cursor keeps its `s` field**, now the Sort in its parsed form (Fields trimmed): `title` and
  `newest` mean what they did (#388's rule: rename a field only on an incompatible change).

## Consequences

- A review that suggests intent values (`"newest_published"`, `"best_rated"`) should read this first:
  the eval cases "newest published books on X" → `-pubdate` and "my best rated" → `-rating` hold the
  model to Calibre's names.
- Each Book shows the value of the first Field through the display table of #391, from the Book
  summaries read, with no new request. A Field that read does not carry (`size`, `uuid`) shows nothing.
- The tool description names no single Sort; the syntax and examples live in the `sort` parameter.
