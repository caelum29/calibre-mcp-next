---
status: accepted
date: 2026-11-25
---

# Destructive and bulk writes ask the human through MRTR elicitation

Amended by [ADR-0034](0034-elicitation-is-a-hand-built-result-read-through-mcp-context.md): how the
result is built without the SDK, and that a connection whose client capabilities are unknown takes
the in-band path of point 3.

The old server confirmed destructive writes in-band: the model called a tool with `preview`, then again
with `confirm: true`. The model sets that flag, so a model steered by text inside a book or its metadata
can confirm a deletion no human saw. Protocol 2026-07-28 lets a `tools/call` return
`resultType: "input_required"` with an elicitation request; the client shows it to the human and
repeats the call with the answer (MRTR). So:

1. A destructive or bulk Write call returns `inputRequired(...)` with a form that shows the Preview, and
   applies only on the human's Confirmation.
2. The Confirmation is bound to that Preview: `requestState` carries what the Preview showed (book ids
   and their versions), signed with an HMAC and given an expiry. The spec requires integrity protection
   because the state comes back from the client. If the Books changed since, nothing is written.
3. A client that does not declare the `elicitation` capability gets the in-band `preview`/`confirm`
   flow, because the spec forbids sending it input requests it did not declare.
4. The status tool reports the connection's Protocol era and client capabilities, so it is visible which
   path each client takes.
5. The Preview and the result of an applied write carry a link to each affected Book in Calibre's web
   UI, in the text and in `structuredContent`, so the human can check the Books in one click before
   confirming and after the write. Calibre moves removed and merged Books to its trash, so a write
   checked this way can still be undone there.

Legacy-era connections are covered by the SDK: `@modelcontextprotocol/server` 2.4.0 turns an
`input_required` result into a real `elicitation/create` request on 2025-era connections (its
`inputRequired.legacyShim`, on by default), so handlers are written once for both eras.
`@nestjs/mcp` 0.0.5 passes an `inputRequired()` return from a `@Tool` method through as is.

## Considered options

- **In-band only (the old server, its D-003):** works in every client, but the confirmation comes from
  the model, not the human. Kept only as the fallback in point 3.
- **The tool never applies an irreversible write; it returns the impact and a link, and the human acts
  in Calibre** (The Agentic Coding Handbook, lesson 6.4, in the course materials collected for
  claude-code-mastery-v3). Rejected by Artem on 2026-11-25: remove and merge go to Calibre's trash,
  so they are not irreversible, and the elicitation already puts a human in the loop. The link part
  is kept as point 5.

## Consequences

Whether Claude Desktop, Claude Code and Cowork declare `elicitation` was not verified on 2026-11-25
(Artem expects Claude Desktop does). The status report answers it on first use.
