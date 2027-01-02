---
status: accepted
date: 2026-11-25
---

# Narrow task tools, designed for host tool search

Amended by [ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md): search by meaning is one
tool with one hit shape and no ranking mode.
Amended by [ADR-0064](0064-the-write-gate-is-the-only-setting-that-changes-the-tool-list.md): Toolsets are removed.

Amended by [ADR-0068](0068-a-delegated-ticket-merges-on-a-session-and-a-reviewer.md):
in a ticket labelled `delegated`, a raise of `MAX_CATALOG_CHARS` does not wait for Artem.
Amended by [ADR-0069](0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md): nor does a raise of
a tool's description limit there, when the delegation reviewer agrees.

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

## Wire names

Added 2026-11-30 with Artem (retro 11, finding 3), after `calibre_update_book` (#220) shipped `id`
because every Read Book tool already did. Applied to the existing tools by
[#226](https://github.com/caelum29/calibre-mcp-next/issues/226).

- **Every name a client sees is snake_case**: input parameters, and every property of
  `outputSchema` and `structuredContent` at any depth (`book_id`, `max_chars`, `next_cursor`,
  `total_chars`). It matches the `calibre_` tool names and the MCP servers models meet most.
- **One canonical name per concept.** A parameter naming a Book is `book_id` (`book_ids` for
  several), a Library is `library_id`. `library_id` accepts a Library ID or a display name
  ([ADR-0026](0026-writes-name-their-library-when-more-than-one-is-served.md)). A result uses
  the same names at any depth (`books[].book_id`, `libraries[].library_id`), so the model passes
  on the name it received; a bare `id` appears nowhere on the wire.
- **Data keeps its spelling.** Identifier types (`isbn`), custom-column keys and Calibre field
  names given as values are data, not names.
- **Code inside is camelCase.** Domain, app and adapter types never carry a wire name; each tool
  maps its parameters to the use-case input and builds `structuredContent` from the use-case result,
  in `src/tools/`. The Server log ([ADR-0020](0020-server-log-written-for-agents.md)) is not the
  wire.
- The server is unreleased, so the rename needs no aliases. Catalog lint checks the casing and the
  canonical names.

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

1. **Catalog lint in CI on every PR.** Built with the first real tool of the Read slice. It checks
   description and `outputSchema` limits, a description on every parameter, snake_case wire names and
   the canonical parameter names, all annotations present, "use X instead" naming a real tool, and the
   total catalog size. The rule for the total, decided with Artem on 2026-12-13 (#607):
   - **A hard gate.** `pnpm check` fails when `catalogSize`, the characters of the model-facing
     `tools/list` JSON, is over `MAX_CATALOG_CHARS` (`test/catalog/catalog-lint.ts`). The value lives
     only there. Characters are the unit; a token count is at most an orientation.
   - **The only bound on the number of tools.** There is no tool-count cap (_Shape_, above), and the
     per-tool limits do not bound that number.
   - **A raise is a Deviation.** A raise of `MAX_CATALOG_CHARS`, or a per-tool exception, is a
     Deviation of the PR that crosses the limit, decided by Artem like any other. A new
     `MAX_CATALOG_CHARS` is rounded up to the next multiple of 5,000. The PR shows the size before and
     after of each tool it changed.
   - **Two PRs that each pass alone** are held apart by the strict required checks of the
     `protect main` ruleset: the second is rebased and runs the catalog test again.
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
