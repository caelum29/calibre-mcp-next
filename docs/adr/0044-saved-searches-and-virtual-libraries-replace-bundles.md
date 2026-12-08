---
status: accepted
date: 2026-12-08
---

# Saved searches and Virtual libraries replace Bundles: names in the expression, no Exclusion markers, one tool per kind

Decided with Artem on 2026-12-08, grilling
[#446](https://github.com/caelum29/calibre-mcp-next/issues/446#issuecomment-7529749108) (Q1, R2-Q1,
R2-Q2, R2-Q5, R3-Q1–Q8, R4-Q1, R4-Q2).

The Old server wrapped Calibre's Saved searches and Virtual libraries in its own concept, the Bundle: a
`filter: "<name>"` parameter on five tools, a `calibre_manage_bundles` tool with an `action`, and
Exclusion markers, Saved searches named with a leading `-` that every discovery search subtracted
unless the caller opted out. Calibre itself needs none of it. Its search language already names both
kinds, `search:"=Name"` and `vl:"Name"`, in any expression and nested, and every Selection in this
server already takes an expression. Calibre has no Exclusion markers: it hides Books only through a
Virtual library a request names, or through a per-user restriction on the Content Server that also
refuses that user all of `/cdb`. Since 9.18 Calibre has `/cdb/cmd` commands that write both kinds
through the running server, each with its own actions: `saved_searches` has no rename, and
`virtual_libraries` has one.

## Decision

- **No Bundle, no `filter`.** An agent scopes a search by writing `search:"=Name"` or `vl:"Name"` in
  the expression it already passes; `calibre_find_books`' description says so in one sentence.
- **No Exclusion markers.** Nothing is subtracted from a search that the expression does not say.
- **The names are read where the agent looks first.** `calibre_list_libraries` lists each Library's
  Saved search and Virtual library names, without write access and on any Calibre version. An
  expression that names an unknown one gets an error that names it and lists the Library's names,
  because Calibre answers it with a bare HTTP 500.
- **One write tool per kind, as Calibre has one command per kind:** `calibre_manage_saved_searches`
  (`list`, `save`, `remove`) and `calibre_manage_virtual_libraries` (`list`, `save`, `rename`,
  `remove`), in Toolset `write` and `WriteModule`, Calibre 9.18 and later. `save` runs the expression
  first and creates or replaces by name, showing the replaced expression; `remove` asks the human
  ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)) and its Preview names the
  expressions that reference the name.

## Considered options

- **Keep `filter` on the Selection tools.** It saves the agent nothing, since the name fits in the
  expression, and it adds a parameter to six schemas under the
  [ADR-0010](0010-results-readable-in-both-channels.md) budget.
- **Keep Exclusion markers.** Artem's five Libraries hold none. An unasked subtraction changes every
  count, and in the Old server the per-search read of the marker list needed a cache and a timeout
  after it held a search for 30 seconds.
- **One tool with a `kind` parameter.** One `tools/list` entry instead of two, but its schema would
  offer actions Calibre does not have for one kind (a Saved search rename), and its name would need a
  term Calibre does not use.

## Consequences

- An agent must learn the two expression forms; the description sentence and the unknown-name error
  teach them.
- A Saved search removed while another expression references it makes that expression fail to parse;
  the Preview says so before the human confirms.
- Two more tools bring `tools/list` near its 65,000-character cap
  ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
