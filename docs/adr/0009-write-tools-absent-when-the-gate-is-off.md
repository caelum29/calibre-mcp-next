---
status: accepted
date: 2026-11-25
---

# Write tools are absent when the Write gate is off

The Old server kept preview-first write tools listed while the Write gate was off and re-annotated them as
read-only, so they could still produce a Preview. That made their annotations lie about what the tool
does, and it left write tools for the model to pick in a setup where they can never apply.

Now:

- **With the Write gate off, every write tool is absent from `tools/list`.** The list is still fixed at
  startup ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)), so the gate is read once when the
  server starts.
- **The status tool says the gate is off** and names `CALIBRE_MCP_ENABLE_WRITE`, so the model can tell
  the user why no write tool exists.
- **Annotations are always honest:** a write tool is never re-annotated as read-only.
- **The Preview lives inside the write tool**: the elicitation form, or the in-band `preview` step for
  clients without `elicitation` ([ADR-0003](0003-confirm-destructive-writes-with-the-human.md)). There are
  no separate preview tools.
- **Analysis stays visible.** Read tools that find what a write could fix (duplicates, quality reports,
  metadata candidates) are read tools and are always listed.

This changes the Write gate's meaning in `GLOSSARY.md`: it decides which tools exist, not which calls
are refused.

## Considered options

- **Listed but refusing** (the Old server's way for tools without a preview). Rejected: the model sees a
  tool it cannot use and learns of it only from an error.
- **Separate read-only preview tools.** Rejected: twice the write tools to search through, and a Preview
  that is not bound to the Confirmation that follows it.
