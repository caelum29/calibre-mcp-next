---
status: accepted
date: 2026-11-30
---

# Confirmation is a hand-built input_required result, read through McpContext

Amends [ADR-0003](0003-confirm-destructive-writes-with-the-human.md): a connection whose client
capabilities are unknown takes the in-band path of point 3.

Decided with Artem on 2026-11-30, in the triage of [#247](https://github.com/caelum29/calibre-mcp-next/issues/247).

Decided in [#34](https://github.com/caelum29/calibre-mcp-next/issues/34), the first ticket that asks
the human (the `nestjs-mcp` skill left the seam to it). ADR-0003 has a destructive write return
`inputRequired(...)` and read the answer with `acceptedContent(...)`. Both come from
`@modelcontextprotocol/server`, which `src/` may not import (the AGENTS.md invariant "No direct MCP
SDK imports in src/", enforced by `test/architecture.test.ts`). `@nestjs/mcp` 0.0.5 re-exports
neither, and its `McpContext` has no client capabilities field. What was checked in `@modelcontextprotocol/server` 2.4.0 and `@nestjs/mcp` 0.0.5:

- `inputRequired()` builds a plain object, `{ resultType: "input_required", inputRequests,
  requestState }`, and the SDK states that "hand-built result literals are equally legal".
  `inputRequired.elicit()` only adds `mode: "form"` to the params.
- `@nestjs/mcp` passes any returned value with `resultType: "input_required"` through
  (`isInputRequiredResult` in `utils/results.util.js`).
- On a retried call, `McpContext.server.mcpReq` holds `requestState()` (the raw string the client
  echoed, as no `requestState.verify` hook is set), `inputResponses` (unvalidated) and, on a
  2026-07-28 request, `envelope["io.modelcontextprotocol/clientCapabilities"]`. A legacy request has
  no envelope, and the `initialize` capabilities sit on the SDK `Server`, which `@nestjs/mcp` does not
  expose.

## Decision

- **No SDK import, no port.** `src/tools/kit/types.ts` mirrors the SDK's `InputRequiredResult`, as
  it already mirrors `CallToolResult` with `ToolResult`, and `src/tools/kit/elicitation.ts` builds the
  literal (`elicitConfirmation`), reads the client capabilities from the envelope
  (`clientCapabilitiesOf`) and the echoed `requestState` with the human's answer
  (`confirmationAnswer`), each parsed with Zod because the client sends them.
  `test/tools/kit/elicitation.test.ts`, which may import the SDK, checks the literal equals what
  `inputRequired()` builds, so an SDK bump that changes the wire shape fails there.
- **The invariant is not bent.** `src/` still imports no SDK module. What this leans on instead is
  `ctx.server`, the SDK request context that `@nestjs/mcp` hands every tool and the `nestjs-mcp`
  skill already names for "what has no shortcut".
- **Use-cases stay protocol-free.** The use-case returns a Preview with its Confirmation token, or
  applies the Confirmation it is given with the human's yes or no; the tool chooses the path.
- **The path follows the declared capabilities.** A client that declares form elicitation
  (`elicitation: {}` or `elicitation: { form: {} }`) gets the Preview as a form, and only its
  accepted answer is a yes; a confirmation the model passes on such a client is ignored. A client
  that declares no form elicitation, and a connection whose capabilities are unknown (every legacy
  connection), get the in-band Preview and confirm with its token. `calibre_status` reports the
  capabilities and the path (ADR-0003 point 4).
- **`requestState` is the Confirmation token**, signed through the `Signer` port and verified by the
  domain (`src/domain/write/confirmation.ts`), never by an SDK hook.

## Considered options

- **A port whose adapter is the only SDK import**, whitelisted in the architecture test. Rejected:
  the SDK functions only build and read plain objects, so the port would hide no I/O, and its
  adapter would still need the `McpContext` the tool already has.
- **Let the SDK's legacy shim elicit on legacy connections too** (`inputRequired.legacyShim`, on by
  default). Rejected for now: without the `initialize` capabilities this server cannot tell whether
  the client takes elicitation, and the spec forbids sending a request the client did not declare.
  It becomes possible when `@nestjs/mcp` exposes the client capabilities on a legacy connection.

## Consequences

Until a client opens 2026-07-28 connections, a destructive write in it is confirmed in-band, by the
model, which is the weaker path ADR-0003 keeps only as a fallback. `AGENTS.md` keeps
`stdio: { legacy: "serve" }` for the clients we target, so this is today's path in Claude Desktop,
Claude Code and Cowork; `calibre_status` shows it on every connection.
