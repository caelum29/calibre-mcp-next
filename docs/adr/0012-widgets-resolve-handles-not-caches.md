---
status: accepted
date: 2026-11-25
---

# Widgets resolve server-issued handles, never a cache

The Old server's MCP Apps widgets (cover board, book card, figures) pulled their data through
widget-only tools, because Claude Desktop does not pass `structuredContent` to the widget. The search
left its result in an in-memory cache for the widget to read. In Claude Desktop the model's calls and
the widget's calls reach two different server processes, so every first read missed and the widget ran
the search again (calibre-mcp #497): 6 to 15 seconds per semantic board, sometimes a different order
than the model saw, and errors logged only in the widget's process. Parallel searches queued those
re-runs until boards failed (calibre-mcp #246).

Now:

- **A result that has a widget carries a handle** naming exactly what the model saw: the Library, the
  ranked book ids, and the query label. The widget's tool resolves the handle by fetching those Books'
  metadata. Nothing is searched again, so any process gives the same answer in the same order. This
  follows the "no sessions" invariant in `AGENTS.md`.
- **Covers are served by this server**, not loaded by the widget straight from the Content Server, so a
  remote Library behind a login ([ADR-0007](0007-optional-login-for-remote-content-servers.md)) still
  shows them.
- **Widget tools are app-only** (`visibility: ["app"]`), so they are not model-facing tools.
- **The text result is complete without the widget**, since not every client draws widgets
  ([ADR-0010](0010-results-readable-in-both-channels.md)).
- A test runs two server instances on one data directory: search in one, resolve the handle in the
  other.

The cover board and the book card are built in the Read slice, with search. The figures widget comes with
the figures port, after the three Slices.
