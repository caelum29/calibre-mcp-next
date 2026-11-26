---
status: accepted
date: 2026-11-25
---

# Narrow task tools, designed for host tool search

The old server capped itself at about 20 model-facing tools and folded several jobs into one tool behind a
`mode` / `scope` / `action` parameter, because selection accuracy drops as confusable tools pile up. Hosts
now defer tool definitions: Claude Code loads only tool names at session start and finds the rest through
its tool search, which matches words in names and descriptions. The research behind this ADR is
[claude-code-mastery-v3 `research/mcp-tool-surface-and-search.md`](https://github.com/caelum29/claude-code-mastery-v3/blob/main/research/mcp-tool-surface-and-search.md)
(its guidance rows G1 to G16 are cited below by number).

## Shape

- **One job and one result shape per tool.** Split a tool when a parameter changes the result shape or
  the side effect (read vs write); keep a parameter that only tunes how the same result is produced
  (ranking mode, sort, limit). The actual tools are settled Slice by Slice as they are built, and
  each Slice's tracking issue lists them (Read:
  [#14](https://github.com/caelum29/calibre-mcp-next/issues/14), Write:
  [#30](https://github.com/caelum29/calibre-mcp-next/issues/30)).
- **No tool-count cap.** The catalog lint and the selection eval below replace it.
- **A few core read tools load up front.** Four or five tools a session almost always needs (finding
  books, reading one, status) carry `_meta["anthropic/alwaysLoad"]: true`; the rest are found by search.
- **No server-side meta-tools** (search, describe, execute). Hosts already defer and search; GitHub and
  Sentry removed theirs for that reason (G12).
- **Toolsets through configuration, as a fallback.** `CALIBRE_MCP_TOOLSETS` narrows the list for a
  client that loads every tool up front. The default set matters most, since most users never change
  it (G4).
- **The list is fixed at startup** and identical on every connection; nothing adds or removes tools
  during a conversation (G13).

## Names

Names keep the `calibre_` prefix (`calibre_find_books`), which also serves as a search key. Renames from
the Old server happen once, at 1.0 ([ADR-0006](0006-next-becomes-calibre-mcp-1-0.md)), without aliases:
the changelog carries an old-to-new table. After 1.0 a rename is a breaking change and needs a major
version.

## Descriptions and parameters

- **The first sentence says what the tool does in the words a user would type** ("Find books in the
  Calibre library by title, author, tag…"). It is what tool search reads, and a host that cuts long
  descriptions keeps it (G6, G7).
- Then, briefly: when to use it, when not, and which other tool to use instead, by its real name.
- About 1,000 characters per tool description.
- **Every parameter has a description**, and a parameter is documented only there, not in server
  instructions or a skill ([ADR-0013](0013-operating-guidance-has-one-owner-per-fact.md)). Names are
  unambiguous (`book_id`, not `id`), closed sets are enums, defaults are stated, and a parameter whose
  format is not obvious (a Calibre search expression) gets one example (G8).

## Annotations

Annotations are hints a client may use, not enforcement. A missing hint defaults to the worst case
(writes, destructive, not idempotent, open world), and some clients read an unset hint differently (the
Agent SDK treats an unset `destructiveHint` as `false` for tools it always asks about). Claude Code
repeats a read-only or idempotent call after a dropped connection only for HTTP servers, so
`idempotentHint` matters here once an HTTP mode exists (#9). Findings: claude-code-mastery-v3 PR #121
(`research/mcp-tool-annotations.md`). So:

- Every tool sets a top-level `title` (clients prefer it over `annotations.title`) and all four hints
  explicitly.
- `openWorldHint: false` everywhere: the domain is one Calibre Library, local or remote. The exception
  is metadata recovery, which Calibre fetches from outside sources.
- `destructiveHint: true` only for delete, merge and overwrite; an additive write (add a Book or a tag)
  is `false`.
- `idempotentHint: true` where repeating the call leaves the same state (set Fields), never for adding a
  Book.
- **Hints are checked, not trusted:** a test fails when a tool with `readOnlyHint: true` reaches any
  write port.

A per-result `untrusted` flag (the experimental trust-annotations extension) is adopted once it is
stable; until then the Untrusted fence protects Book text ([ADR-0001](0001-port-by-vertical-slices.md)).

## Checks that replace the cap

1. **Catalog lint in CI on every PR.** It checks description and `outputSchema` limits, a description on
   every parameter, all annotations present, "use X instead" naming a real tool, and the total catalog
   size. Built with the first real tool of the Read slice.
2. **An LLM tool-selection eval** of realistic requests in Ukrainian, English and Russian, each with the
   expected tool or chain (G14). It runs when a PR changes tool names, descriptions or schemas, and on
   demand, in two modes: all tools loaded, and deferred behind tool search, since that is how Claude
   Code sees them. Built once there are about five tools to confuse.

## Considered options

- **Keep the old ≤ 20 cap with mode parameters.** Rejected: one tool with several result shapes breaks
  code that calls it, needs long steering descriptions, and the cap was set before hosts deferred tools.
- **A server-side search-and-execute gateway.** Rejected: it duplicates host tool search and adds calls.
- **Tools added or removed per conversation.** Rejected: it invalidates prompt caches and the spec
  forbids varying the list per connection.
