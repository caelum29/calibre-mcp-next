---
status: accepted
date: 2026-12-31
---

# The Write gate is the only setting that changes the tool list

Decided with Artem on 2026-12-31, in the grilling of candidate 4 of the architecture review of 2026-12-29.

Amends [ADR-0008](0008-narrow-tools-for-host-tool-search.md) and
[ADR-0024](0024-content-server-endpoints-map-to-task-tools.md), which brought Toolsets;
[ADR-0051](0051-the-reader-draws-a-format-in-the-view-from-bytes-fetched-through-a-handle.md),
[ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md) and
[ADR-0061](0061-figures-are-pointers-and-markers-live-only-in-the-indexs-view.md), which put tools in one; and
[ADR-0060](0060-the-index-is-built-fresh-with-vectors-and-only-the-cli-downloads-models.md): when
`calibre_status` shows the Index. Keeps [ADR-0009](0009-write-tools-absent-when-the-gate-is-off.md).

## What was wrong

A write tool was listed when the Write gate was on **and** the Toolset `write` was on, and each text that
names a tool had to know both. Most knew one or neither. Checked on fakes on 2026-12-31:

- With the gate on and `CALIBRE_MCP_TOOLSETS=core,reading,curation`, `calibre_status` said "Write gate: on
  (write tools are listed)" and `calibre_find_duplicates` sent the model to `calibre_merge_books`. Neither
  was true.
- With the gate off and `write` left out, the advice was to set `CALIBRE_MCP_ENABLE_WRITE=1`. After that and
  a restart there was still no write tool.
- Seven more texts named a tool of a Toolset that may be off: with `core,annotations`,
  `calibre_search_annotations` pointed to `calibre_search_in_book`.

## Decision

- **Toolsets are removed**: `CALIBRE_MCP_TOOLSETS`, the Toolset each tool class declares, and what
  `calibre_status` says of them. The variable is then read by nothing.
- **The Write gate stays, off by default, as the one setting that changes `tools/list`.** Read, Curation,
  Semantic search and Figures tools are always listed; write tools are listed when the gate is on. A text
  may therefore name any tool that is not a write tool without asking, and one that names a write tool asks
  the gate alone.
- **`calibre_status` always says where the Index stands.** With no Index, one line for the whole server says
  that it is not built, which tool waits for it and how the user builds it; no Index file is opened. Once
  there is an Index, it shows what ADR-0060 says under _Index coverage_. The ticket that builds it settles
  the words.

Where another accepted ADR says that a tool is in the Toolset `write`, read "listed only with the Write gate
on"; any other Toolset, "always listed".

## Why

- **The reason for Toolsets is mostly gone.** They were a fallback for a client that loads every tool up
  front. Claude Code defers tool definitions, and other clients can leave out single tools themselves
  (Codex has `enabled_tools` and `disabled_tools`).
- **The server is small for them.** Servers that have such groups are often much larger: GitHub's README
  lists about 100 tools and `mcp-atlassian` 98, and both have a smaller `default` set. This server has 16
  model-facing tools, 25 with writes, and listed all of them unless the user found the variable.
- **Its groups work together.** Curation proposes what the write tools apply, and an Annotation leads to the
  text around it, so a narrowed list cuts through a workflow.
- **The time is right.** Toolsets can come back in any release; taking them out after 1.0 would break
  settings.

The cost: a client that loads everything and filters nothing reads about 32,000 characters of names,
descriptions and input schemas with the gate off (55,500 with it on), where `core` alone was 9,000.
Look at this again when the list nears 40 to 50 tools, or a user of such a client reports it.

## Considered options

- **One function that says whether a Toolset is listed, asked by every text.** Rejected: it adds a check to
  each such text, and to every hint of Semantic search and Figures, to keep a setting with no known user.
- **Removing only the Toolset `write`.** It mends the write texts and leaves the other seven.
- **`write` as a Toolset that is off by default, and no Write gate.** Rejected: to turn writes on, the user
  would have to name every other Toolset too, and would miss each new one.
- **No Write gate either.** Rejected: `calibre_update_book` and adding files by path write without a
  Confirmation, so a new installation could change a Library at once.
- **Saying nothing of an Index that is not built.** Rejected: the search tool is in every list now, so the
  status is where the model looks for why it does not work.
