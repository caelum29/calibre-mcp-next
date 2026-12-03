---
status: accepted
date: 2026-11-25
---

# Results are readable in both channels and stay within a budget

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
  matches such a field line by line (#147: the Outline's `titles`).
- **`outputSchema` stays lean**, about 1,500 characters per tool, because hosts count it against the
  tool's definition; the catalog lint checks it ([ADR-0008](0008-narrow-tools-for-host-tool-search.md)).
  The Old server's semantic search spent 5.8K characters on it. A tool may go past it only through
  the catalog lint's exception table (`OUTPUT_SCHEMA_EXCEPTIONS` in `test/catalog/catalog-lint.ts`),
  each entry with its own limit and reason. Decided with Artem on 2026-11-30, for
  `calibre_update_books` (#244); `calibre_status` joined it on 2026-12-01, for Write access (#223), and
  `calibre_get_book` the same day, for the Book card's Widget handle (#24). On 2026-12-03 the
  `calibre_status` limit rose to 1,910, for its converters (#111).
- **A result stays under about 8K tokens.** Longer results paginate and say how to get more ("Showing 20
  of 212. Next: cursor …"), with a server-issued Cursor where position matters.
- **No `_meta["anthropic/maxResultSizeChars"]`**: results are kept small instead of raising the host's
  limit.
- **No `response_format` parameter** for now. It is added only if the eval shows the model needs a
  concise and a detailed form of the same result.
