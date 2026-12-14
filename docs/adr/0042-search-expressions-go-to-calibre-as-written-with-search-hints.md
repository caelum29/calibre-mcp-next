---
status: accepted
date: 2026-12-08
---

# Search expressions go to Calibre as written, with Search hints; only ISBN forms and regex parentheses are rewritten

Decided with Artem on 2026-12-08, grilling
[#452](https://github.com/caelum29/calibre-mcp-next/issues/452#issuecomment-7523891283) (Q1, Q6,
R2-Q1, R2-Q2, R2-Q6).

A wrong Search expression rarely fails in Calibre: it finds fewer Books, often 0, which an agent reads
as "the Library has none". Calibre's parser takes `word:` as a Field only when the word is one of the
Library's search terms; any other `word:` is searched as plain text in every Field, so `year:2020` finds
0 Books where `pubdate:2020` finds 57 (live, 2026-12-08). Its parser also consumes a backslash before
`\`, `"`, `(` and `)`, so a regex written as Python writes it, `tags:"~^scanned \(no text\)$"`, finds 0
Books, and `\\(` finds 26; `\.`, `\+`, `\d` work either way.

## Decision

- **An unknown Field is a Search hint, never a refusal.** The expression is sent as written; the result
  adds a line naming the word and the nearest Fields, whatever the total. A built-in list of Calibre's
  standard search terms answers first; only a word it does not know costs one read of the Library's
  field metadata (custom columns, user categories), uncached.
- **Regex parentheses are the one rewrite of an agent's syntax.** Inside a `~` value the server adds a
  backslash before each `\(` and `\)` that Calibre would consume, reading left to right as Calibre does.
  An agent that follows Calibre's manual (`\\(`) and one that writes a Python regex (`\(`) both get the
  regex they meant. The expression sent is shown as `sent_query`, as for ISBN forms (#237).
- **The same rules hold wherever an expression reaches Calibre**: `calibre_find_books`, the Selection
  of the bulk Write tools, the `within` scope of `calibre_search_full_text`, and the `query` of
  `calibre_rename_category_item` and `calibre_remove_category_item` (its Preview names the expression
  sent in the text alone, with no `sent_query`; #647).

## Considered options

- **Refuse an unknown Field with `invalid_input`.** It costs the agent the same one call as a hint, and
  it would refuse what Calibre answers: text holding a colon (`doi:10.1000/…`) and the grouped search
  terms a Library owner defines, which the Content Server does not expose.
- **Send every `~` value super-quoted (`"""…"""`), so one backslash is always enough.** An agent that
  doubled its backslashes, as Calibre's manual says, would then search for a literal backslash and
  find 0 Books.
- **Double every single backslash.** The same trap: `\\(` doubled again means a literal backslash.
- **Only warn.** The rewrite is unambiguous, so a warning would spend a call the agent need not make.

## Consequences

- A Library's grouped search terms get an unknown-Field hint although Calibre knows them; the hint says
  "a Field this server can see" for that reason.
- A literal backslash in a regex (`\\` meant as Python's) stays ambiguous and is sent as written.
