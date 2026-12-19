---
status: accepted
date: 2026-12-19
---

# An SDK extension logs what the SDK rejects, and a line that is not JSON leaves no record

Decided with Artem on 2026-12-19, on the pull request for
[#64](https://github.com/caelum29/calibre-mcp-next/issues/64). Amends
[ADR-0020](0020-server-log-written-for-agents.md), _What the SDK rejects before Nest_.

ADR-0020 wrapped stdin and stdout in a wire tap because nothing else saw the calls the SDK refuses.
`@modelcontextprotocol/server` 2.5.0 has `ctx.use("tools/call", …)`, and
[ADR-0052](0052-mcp-extensions-take-the-sdks-server-extension-shape.md) lets an extension reach it.

## Decision

- **`src/tools/extensions/sdk-rejections.ts` logs `arguments rejected`, `result rejected` and
  `unknown tool`** from middleware around `tools/call`, with the events, levels and `meta` of
  ADR-0020. It changes neither the answer nor the error. The wire tap is deleted.
- **The `invalid frame` event is dropped.** Only the byte stream shows it. A line that is JSON but not
  JSON-RPC is still logged, as `MCP stdio error: <message>`. A line that is not JSON leaves no record:
  the SDK's `ReadBuffer` skips it.
- **The server advertises `io.github.caelum29/sdk-rejections: {}`** under `capabilities.extensions`,
  as the SDK does for every extension's id.

## Considered options

- **Keep a tap on stdin for `invalid frame`.** Keeps the stream wrapping this change removes, for a
  line no SDK client sends.
- **Attach the middleware from another extension**, to add no capability key. It would tie the log to
  MCP Apps or Skills.
