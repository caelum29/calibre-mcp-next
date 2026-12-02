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
   checked this way can still be undone there. A Category item change
   ([ADR-0037](0037-category-item-changes-go-through-calibre-items-bound-to-book-ids.md)) links only
   the Books its Preview lists, and no Book in its result (decided with Artem on 2026-12-02).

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

Checked on 2026-12-02 in Anthropic's docs and issues, not yet against this server on a 2026-07-28
connection:

- **Claude Code in a terminal** declares `"elicitation": {}` (form mode) and shows the form; URL mode
  is refused ([anthropics/claude-code#48164](https://github.com/anthropics/claude-code/issues/48164)).
  In VS Code, `claude -p` and the Agent SDK the request is cancelled
  ([Claude Code MCP docs](https://code.claude.com/docs/en/mcp)).
- **Claude Desktop's chat** does not declare it
  ([anthropics/claude-code#88901](https://github.com/anthropics/claude-code/issues/88901): `elicit_form=false`;
  feature request [#41347](https://github.com/anthropics/claude-code/issues/41347)).
- **Cowork and the Code tab of Claude Desktop** declare it but never show the form: the request comes
  back cancelled or declined, or hangs for 60 seconds
  ([#56243](https://github.com/anthropics/claude-code/issues/56243),
  [#94450](https://github.com/anthropics/claude-code/issues/94450), #88901). The docs say "You can't
  answer in the Cowork option".
- No Claude client documents protocol 2026-07-28 or `input_required` results (Claude Code changelog
  up to 2.1.334, 2026-12-01).

Today every one of them connects in the Legacy era, where this server sees no client capabilities, so
all take the in-band path of point 3: the model passes the token back after the human said yes in
the conversation (`calibre_status` from Claude Desktop on 2026-12-02: `protocol_era: "legacy"`,
`client_capabilities: "unknown"`, `confirmation_path: "in_band"`). Once a client opens 2026-07-28
connections, point 3 trusts what it declares: Cowork as it behaves today would decline every
destructive or bulk write without asking anyone. Check `calibre_status` in each client before
dropping `stdio: { legacy: "serve" }`.
