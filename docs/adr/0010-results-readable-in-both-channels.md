---
status: accepted
date: 2026-11-25
---

# Results are readable in both channels and stay within a budget

Amended by [ADR-0050](0050-a-book-line-shows-the-fields-the-agent-asks-for-through-include.md): the detail
parameter of `calibre_find_books` names Calibre lookup names, not a closed enum of groups.
Amended by [ADR-0059](0059-one-passage-search-tool-with-one-hit-shape.md): four search tools go
past the `outputSchema` size.
Amended by [ADR-0069](0069-a-delegated-pr-waits-only-for-what-cannot-be-left-out.md): in a ticket labelled
`delegated`, an exception to the `outputSchema` size does not wait for Artem when the delegation reviewer agrees.

A tool result has two channels: `content` (text) and `structuredContent` (JSON). Clients do not show the
model the same one. Measured on the Old server (calibre-mcp #434): Claude Desktop shows the model the
text only; Claude Code shows `structuredContent` on success and the text on `isError`. So:

- **Both channels carry every fact the model must act on**: ranked hits, excerpts, cursors, totals,
  error codes. The text uses labelled lines (`Book 146: Title — Author`), not a JSON dump. A parity test
  checks, for every tool, that each field of `structuredContent` the model needs also appears in the
  text.
- **Book text is fenced in both channels**: a `structuredContent` field holding Book text carries the
  same Untrusted fence as the text, one nonce per result; the parity test checks it (#99). Several
  Book-text values of one list may share one fenced field, one value per line, and the parity test
  matches such a field line by line (#147: the Outline's `titles`). A short Field's value from outside
  the Library (title, author, series, tag, publisher, identifier value, a short custom column's text) is
  fenced only when it is long, more than 200 characters, each value on its own and by the same decision
  in both channels; a result with no long value carries no fence and no fence legend. Tools that already
  fence every short value keep doing so. Decided with Artem on 2026-12-13,
  [#478](https://github.com/caelum29/calibre-mcp-next/issues/478).
- **`outputSchema` stays lean**, about 1,500 characters per tool, because hosts count it against the
  tool's definition; the catalog lint checks it ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
  The Old server's semantic search spent 5.8K characters on it. A tool may go past it only through
  the catalog lint's exception table (`OUTPUT_SCHEMA_EXCEPTIONS` in `test/catalog/catalog-lint.ts`),
  each entry with its own limit and reason. Decided with Artem on 2026-11-30, for
  `calibre_update_books` (#244); `calibre_status` joined it on 2026-12-01, for Write access (#223), and
  `calibre_get_book` the same day, for the Book card's Widget handle (#24). On 2026-12-03 the
  `calibre_status` limit rose to 1,910, for its converters (#111). On 2026-12-08 the
  `calibre_update_books` limit rose to 1,600, for the Search hints of its Preview (#464). On 2026-12-09
  `calibre_find_duplicates` joined it at 1,950, for its groups' Books and facts (#490). On 2026-12-13
  `calibre_add_books` joined it at 2,200, for a large folder's Preview and its confirmation (#574).
  On 2026-12-14 its limit rose to 2,230, for the query of a Folder import's closing line (#575), and the
  `calibre_find_duplicates` limit rose to 2,000, for the Search hints of its query (#635).
  On 2026-12-23 it rose to 2,200, for its Annotation counts and shared Formats' sizes (#491).
- **A result stays under about 8K tokens.** Longer results paginate and say how to get more ("Showing 20
  of 212. Next: cursor …"), with a server-issued Cursor where position matters.
- **No `_meta["anthropic/maxResultSizeChars"]`**: results are kept small instead of raising the host's
  limit.
- **No `response_format` parameter** for now. It is added only if the eval shows the model needs a
  concise and a detailed form of the same result. Decided with Artem on 2026-12-08, in the grilling of
  [#406](https://github.com/caelum29/calibre-mcp-next/issues/406) and
  [#443](https://github.com/caelum29/calibre-mcp-next/issues/443):
  - **The default result carries what the next step most often needs**, since a missing group costs a
    whole call: `calibre_get_book` shows the Book's Comments (GLOSSARY), whole up to a cap, fenced in
    both channels. A group that is large and rarely needed is opt-in through a named argument of its
    own tool: `calibre_get_book`'s `include_cover` (`thumbnail`, or `large` when small print matters)
    adds the cover as an image block, for reading a title and author that the Fields got wrong.
  - **When the eval asks for more**, the detail parameter is a per-tool `include` list over a closed
    enum of named groups, not one `response_format` axis: this server's ids are small and every next
    call needs them, and its bulky parts are a few known groups. A group not asked for is absent from
    `structuredContent` (optional properties of the one `outputSchema`), the result says in both
    channels what it left out and how to get it, and a Cursor carries the chosen groups so page 2
    matches page 1.
  - **No GraphQL or other query language over Book fields**, for the model or for code. Model-written
    GraphQL is right in about a third to a half of cases on real schemas (NL2GraphQL benchmarks), the
    schema would spend the catalog budget, its errors are hard to make actionable
    ([ADR-0016](0016-expected-failures-are-result-values.md)), and it turns task tools into a query
    endpoint ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
  - **The Untrusted fence stays inside the strings**, in both channels. No `untrusted` key beside a
    value in `structuredContent`: the model has no evidence behind such a key, and code reads trust
    from `_meta` (MCP trust annotations), which a result gets once a client reads it.

## Lines only the text carries

A line of the text with no counterpart in `structuredContent`. `test/catalog/channel-parity.test.ts`
reads this table and checks that a `calibre_find_books` page with a next page carries the listed line and no
other line without a fact; it does not check the other tools.

| Tool                 | Line                                                                                                                                                          | When                                                                                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `calibre_find_books` | `For a Field of each of these Books, pass include with up to 3 Fields (e.g. "rating,tags" or "series,pubdate") instead of calling calibre_get_book per Book.` | A page of two or more Books without `include` ([ADR-0050](0050-a-book-line-shows-the-fields-the-agent-asks-for-through-include.md)); the parameter's description says it. |
