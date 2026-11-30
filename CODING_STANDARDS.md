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
- **Review against the rule, not the neighbours.** Until #226 merges, the Read tools still use
  camelCase and `id`; new code follows this section.
