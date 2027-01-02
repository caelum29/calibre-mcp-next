# Coding standards

Judgement-call rules the `/code-review` Standards reviewer checks on a diff. A rule that lint, the
architecture test or the catalog tests already enforce is not here. Each rule links the ADR that owns
the decision; read the ADR for the why.

## Tool wire names

[ADR-0008, _Wire names_](docs/adr/0008-narrow-tools-for-host-tool-search.md#wire-names): snake_case
on the wire (`book_id`, `library_id`, `next_cursor`), camelCase in code. Catalog lint checks the
declared schemas; the reviewer checks the rest:

- **The tool is the only translator.** A tool maps its parameters to the use-case input and builds
  `structuredContent` from the use-case result with an explicit mapping. A snake_case property in a
  domain, app or adapter type is a violation, except where an adapter parses Calibre's own payload
  (`series_index` in Calibre's JSON) into a camelCase type.
- **Mapping is per field, never a generic key converter.** A deep snake/camel converter over a
  result also rewrites data keys (identifier types, custom-column keys).
- **Loose objects count.** Keys of a `structuredContent` object the schema declares loose
  (`z.looseObject`) are wire names too; lint cannot see them.
- **Text says the wire name.** A tool or parameter description, a hint, an error message or the
  text content that names a parameter or field uses its wire name (`max_chars`, `next_cursor`).

## Tool limits

- **A tool's limits, and every number its description or hints state, come from its domain report
  module; the tool never declares its own** ([#380, Q7](https://github.com/caelum29/calibre-mcp-next/issues/380#issuecomment-7454991554)).

## Refused arguments

- **A bound that a model can break is checked in the tool, never left to the schema**: an empty `query`, one item too
  many in a list, two parameters that exclude each other, a parameter that another one needs. The tool answers
  `invalid_input` with what was wrong and the next step. The schema declares types only, because its refusal reaches the
  model as the SDK's "Input validation error", with no code and no next step. Decided with Artem on 2026-12-31, as
  before for single tools in [#180](https://github.com/caelum29/calibre-mcp-next/issues/180),
  [#379](https://github.com/caelum29/calibre-mcp-next/issues/379) and
  [#900](https://github.com/caelum29/calibre-mcp-next/issues/900). It holds for new tools and for parameters a diff
  adds; older ones change when a ticket says so. A `limit` above its maximum is not refused: `limitParam` cuts it, as
  today.

## Seam tests

[ADR-0014](docs/adr/0014-test-first-at-seams-agreed-in-the-ticket.md):

- A parameter that takes a value another tool returns (offset, cursor, quote, Handle) has a seam
  test that feeds it that tool's real output over the fakes, on test data shaped like a real Book
  (an excerpt cut from longer text, a heading at the top of a page). A `book_id` passed back
  unchanged does not count.

## Code comments

A code comment states a **fact the code cannot show**: how Calibre behaves, why a rule exists, what
breaks if the line changes. These rules apply to the comments a diff adds or rewrites. An older
comment on code the diff changes answers only to the first one.

- **True after the diff.** A change to code updates or deletes the comment that describes it, the
  file header included. A file, tool or option a comment names exists: here, in Calibre or a
  dependency, or in the Old server when the comment says so ("Ported from the Old server's
  src/logging.ts").
- **The reason is in the comment.** `#431`, an ADR number or "decided with Artem" may follow a
  reason, never stand in for one. An issue of the Old server is written `calibre-mcp #655`.
- **History goes in the PR or an ADR.** Which run found the case, what the ticket left out, that a
  choice was deliberate: these help the reviewer once. A comment on a choice says what goes wrong
  otherwise. Origin is not history and stays: what the code is ported from, or that it is not a port
  of Calibre's GPL code.
- **One home per reason.** A reason several files share is written in the module that owns it; the
  others name that module or say nothing.
- **Short.** A file header is one to three lines. Beyond the header and the class JSDoc the
  architecture test requires, a name that already says it all needs no comment.

```ts
// Keep: without it the tolerance reads as a bug.
// ±1 day: Calibre stores a date-only pubdate as a local midnight, read back in UTC, and moves
// the 1st to the 2nd and a month's last day back one (except 31 Dec) on purpose (#495)

// Rewrite: "languages are checked first: Artem's decision on #321" gives no reason.
// Delete: "Added after the #581 mutation run." The test name says what is covered.
```

## Spec review

- A **Deviation** is what the ticket did not ask for and Artem can see in behaviour. Always one,
  visible or not, when the ticket did not ask for it: a changed existing test assertion (one already on `main`); an added,
  changed or contradicted ADR; a limit or cap set or moved; a hook or CI file touched; a
  client-facing value, outcome, error code or message text added or changed. A field in the answer
  of an app-only tool (`_meta.ui.visibility: ["app"]`), which only the Widget's view reads, is not
  client-facing and goes under `## Decisions`; what the view then shows or tells the model stays a Deviation. What
  Artem cannot see and is not on this list goes under `## Decisions`. A kept "not asked for" finding of the Spec
  review is judged by the same rule. Examples: [AGENTS.md](AGENTS.md), _Decisions_.
